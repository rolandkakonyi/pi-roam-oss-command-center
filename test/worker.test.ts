import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	RequestInbox,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Dashboard } from "../contract.ts";
import { DashboardApproval } from "../requests.ts";
import type { State } from "../state.ts";
import { mockDiscovery } from "./fixture.ts";
import { stage } from "./plugin.ts";

it("runs inspect and act from the first dashboard turn, then settles the actual request through the owner RPC", async (t) => {
	const server = await testServer({ plugins: [await stage(t), TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const person = await owner(server, context);
	const login = mockDiscovery(t);
	const session = await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			await until(app.snapshot, (x) => !!x, ctx);
			assert.deepEqual(JSON.parse(await app.send({ command: JSON.stringify({ op: "connect", login }) }, ctx)), {});
			return ids.session((JSON.parse(app.snapshot.value) as State).dashboardSession);
		},
		context,
		{ principal: person },
	);
	const code = `
		const doc = await api("rolandkakonyi__oss_command_center");
		if (!doc.includes("__inspect") || !doc.includes("__act")) throw new Error("Dashboard tools missing");
		const { repos, login } = await tools.rolandkakonyi__oss_command_center__inspect({});
		const change = { op: "include", repo: login + "/" + repos[0].name };
		return await tools.rolandkakonyi__oss_command_center__act({command:JSON.stringify({op:"rules",change})});`;
	await server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by: person, script: [callAnswer("codemode", { code }), "Done."] },
			ctx,
		);
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const watch = await list.list.watch(ctx);
		const thing = idOf(AgentKind, watch.value.rows[0]!);
		await watch.stop();
		assert.ok(thing);
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
		await withTicks(agent, "configure")!.setModel(
			{ conversation: ROOT_CONVERSATION, model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
		const control = await ctx.get(SessionControl, { session });
		await control.send({ text: "Propose including my demo.", requestId: uuidv7(), author: person }, ctx);
		const view = await ctx.get(Workspace, { workspace: session });
		const activity = await until(view.activity!, (a) => a.attention === "failed" || !!a.summary?.answeredAt, ctx);
		assert.notEqual(activity.attention, "failed");
	}, context);
	await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			const state = JSON.parse(app.snapshot.value) as State;
			assert.equal(state.rules.matches.repo.included, false);
			assert.ok(state.proposal, "The initial agent turn should have created a proposal");
			const inbox = await ctx.get(RequestInbox, {});
			const requests = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
			assert.equal(requests.length, 1);
			assert.equal(requests[0].type, DashboardApproval.name);
			const { review, ...receipt } = state.proposal;
			assert.equal(review?.confirm, "Apply changes");
			assert.deepEqual(requests[0].input, receipt);
			const result = await app.send({ command: JSON.stringify({ op: "approve", id: state.proposal.id }) }, ctx);
			assert.equal(JSON.parse(result).applied, true);
			assert.equal((JSON.parse(app.snapshot.value) as State).rules.matches.repo.included, true);
			assert.equal((await inbox.page({ closed: true, limit: 1 }, ctx)).rows[0].outcome?.kind, "resolved");
		},
		context,
		{ principal: person },
	);
});
