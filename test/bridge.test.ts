import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type RequestId,
	RequestInbox,
	SessionRequestWrites,
	until,
	type Writable,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { agentAsks, ids, owner, testPlugin, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	ROOT_CONVERSATION_ID,
	type TaskId,
	withChordHost,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { admitAgent, settleApproval } from "../agent-access.ts";
import { Agent } from "../contract.ts";
import { currentProposal, DashboardApproval } from "../requests.ts";
import { Sessions } from "../sessions.ts";
import { stage } from "./plugin.ts";

const session = ids.session("dashboard");
const proposal = {
	id: "pending",
	title: "Change rules?",
	summary: "One repository added",
	createdAt: "2026-03-01T00:00:00Z",
};

it("exposes tools by live worker role and requests review without executing a privileged command", async (t) => {
	let role: Writable<string>;
	const calls: unknown[] = [];
	const raised: unknown[] = [];
	const server = defineFacet((host) => {
		host.serve(
			Agent,
			(_params, _principal, _admitted, self) => {
				role = self.writable("dashboard");
				return {
					role: self.derive([role], ([value]) => value),
					async run({ input }) {
						const call = JSON.parse(input);
						calls.push(call);
						return JSON.stringify(call.op === "act" ? { proposal } : { ok: true });
					},
				};
			},
			{ admit: admitAgent },
		);
		host.serve(
			SessionRequestWrites,
			() => ({
				async raise({ type, input }) {
					raised.push({ type, input });
					return { request: "native" as RequestId, status: "open" };
				},
				withdraw() {
					throw new Error("unexpected withdrawal");
				},
			}),
			{ admit: admitAgent },
		);
	});
	const harness = defineFacet((host) => {
		host.serve(HarnessPlugins, {
			compose: (rows) =>
				new Map(rows.flatMap((row) => row.value.map((value) => [value.name, { ...row, value }] as const))),
		});
	});
	const worker = await testPlugin(
		await stage(t),
		{
			kind: "worker",
			session,
			server: [{ name: "test.server", facet: server }],
			stubs: [{ name: "pi.harness", facet: harness }],
		},
		context,
	);
	t.after(() => worker.close(context));
	const plugins = await worker.host.registry(HarnessPlugins, context);
	const name = "rolandkakonyi.oss-command-center.tools";
	const namespace = "rolandkakonyi__oss_command_center";
	const bounded = withAbortSignal(AbortSignal.timeout(10000), context);
	await until(plugins, (p) => p.has(name), bounded);
	const tools = () => plugins.value.get(name)?.value.tools ?? [];
	assert.deepEqual(
		tools().map((t) => t.name),
		[`${namespace}__inspect`, `${namespace}__act`],
	);
	const ctx = withRequestInvocation(
		{ conversationId: ROOT_CONVERSATION_ID, callId: "test", taskId: 1 as TaskId },
		withChordHost(worker.host, bounded),
	);
	async function call(verb: string, params: object) {
		const tool = tools().find((tool) => tool.name === `${namespace}__${verb}`);
		assert.ok(tool);
		const result = await tool.execute(params as never, {} as never, ctx);
		return result.structuredOutput;
	}
	await call("inspect", { key: "R#2" });
	for (const cmd of [
		{ op: "session" },
		{ op: "connect" },
		{ op: "approve", id: "pending" },
		{ op: "cancel", id: "pending" },
	]) {
		assert.match(JSON.stringify(await call("act", { command: JSON.stringify(cmd) })), /maintainer/);
	}
	assert.deepEqual(calls, [{ op: "inspect", key: "R#2" }]);
	const command = JSON.stringify({ op: "rules", change: { op: "include", repo: "me/example" } });
	assert.deepEqual(await call("act", { command }), {
		proposal,
		applied: false,
		receipt: { request: "native", status: "open" },
	});
	assert.deepEqual(raised, [{ type: DashboardApproval.name, input: proposal }]);
	role!.set("work");
	await until(plugins, (p) => p.get(name)?.value.tools?.length === 1, bounded);
	await call("share", { analysis: "Migration details" });
	assert.deepEqual(calls.at(-1), { op: "share", analysis: "Migration details" });
	role!.set("");
	await until(plugins, (p) => !p.has(name), bounded);
	assert.deepEqual(worker.errors, []);
});

it("settles only the matching live owner request, including decisions made outside the card", async (t) => {
	const server = await testServer({ plugins: [await stage(t)] }, context);
	t.after(() => server.close(context));
	const person = await owner(server, context);
	const sessions = new Sessions({ value: server }, person.person);
	const dashboard = await server.host.root((ctx) => sessions.dashboard(undefined, ctx), context);
	const input = { input: proposal, why: "Review" };
	const id = await agentAsks(server.host, ids.session(dashboard), DashboardApproval, input, context);
	await server.host.root(
		async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			await settleApproval(ctx, dashboard, "other", "approved");
			await settleApproval(ctx, "other", proposal.id, "approved");
			assert.equal((await inbox.actionablePage({ limit: 1 }, ctx)).rows[0]?.request, id);
			await settleApproval(ctx, dashboard, proposal.id, "approved");
			assert.equal((await inbox.page({ closed: true, limit: 1 }, ctx)).rows[0]?.outcome?.kind, "resolved");
			const next = { ...proposal, id: "second" };
			await agentAsks(server.host, ids.session(dashboard), DashboardApproval, { ...input, input: next }, context);
			await settleApproval(ctx, dashboard, next.id, "cancelled");
			assert.equal((await inbox.page({ closed: true, limit: 1 }, ctx)).rows[0]?.outcome?.kind, "declined");
		},
		context,
		{ principal: person },
	);
});

it("does not offer a decision for an obsolete card or changed proposal", () => {
	const state = { dashboardSession: session, proposal };
	assert.equal(currentProposal(state, session, proposal), true);
	assert.equal(currentProposal(state, "other", proposal), false);
	assert.equal(currentProposal(state, session, { ...proposal, summary: "different" }), false);
	assert.equal(currentProposal({ ...state, proposal: undefined }, session, proposal), false);
});
