import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	Question,
	RequestInbox,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { agentAsks, ids, owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Agent, Dashboard } from "../contract.ts";
import { DashboardApproval } from "../requests.ts";
import { Sessions } from "../sessions.ts";
import type { State } from "../state.ts";
import { mockDiscovery } from "./fixture.ts";
import { stage } from "./plugin.ts";

it("loads on Pi, scopes tool access to the private session and applies only a human-confirmed onboarding proposal", async (t) => {
	const server = await testServer({ plugins: [await stage(t)] }, context);
	t.after(() => server.close(context));
	const primary = await owner(server, context);
	const guest = await person(server, { name: "Other" }, context);
	await assert.rejects(
		server.host.root(
			async (ctx) => {
				await ctx.get(Dashboard, {});
			},
			context,
			{ principal: guest },
		),
	);
	const login = mockDiscovery(t);
	await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			const snapshot = () => JSON.parse(app.snapshot.value) as State;
			await until(app.snapshot, (x) => !!x, ctx);
			assert.equal(snapshot().login, "");
			const send = async (command: object) => JSON.parse(await app.send({ command: JSON.stringify(command) }, ctx));
			assert.deepEqual(await send({ op: "connect", login }), {});
			const connected = snapshot();
			assert.equal(connected.repos.length, 1);
			assert.equal(connected.rules.matches.repo.included, false);
			const worker = { kind: "worker" as const, session: ids.session(connected.dashboardSession) };
			const propose = await server.host.root(
				async (workerCtx) => {
					const agent = await workerCtx.get(Agent, {});
					assert.equal(agent.role.value, "dashboard");
					const act = async (command: object) =>
						JSON.parse(
							await agent.run(
								{ input: JSON.stringify({ op: "act", command: JSON.stringify(command) }) },
								workerCtx,
							),
						);
					const { proposal } = await act({ op: "rules", change: { op: "include", repo: `${login}/demo` } });
					assert.match(proposal.summary, /1 added/);
					assert.match((await act({ op: "approve", id: proposal.id })).error, /maintainer/);
					return proposal;
				},
				ctx,
				{ principal: worker },
			);
			assert.equal(snapshot().rules.matches.repo.included, false);
			assert.equal((await send({ op: "approve", id: propose.id })).applied, true);
			assert.equal(snapshot().rules.matches.repo.included, true);
			assert.match((await send({ op: "approve", id: propose.id })).error, /resolved/);
			const limit = await send({ op: "sessionLimit", limit: 5 });
			assert.equal((await send({ op: "approve", id: limit.proposal.id })).applied, true);
			assert.equal(snapshot().sessionLimit, 5);
			await send({ op: "refresh" });
			assert.equal(snapshot().sessionLimit, 5);
		},
		context,
		{ principal: primary },
	);
});

it("reconciles orphaned and late approvals without a dashboard client or a decision on unrelated requests", async (t) => {
	const server = await testServer({ plugins: [await stage(t)] }, context);
	t.after(() => server.close(context));
	const principal = await owner(server, context);
	const login = mockDiscovery(t);
	const { session, obsolete, pending } = await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			await until(app.snapshot, (x) => !!x, ctx);
			const send = async (command: object) => JSON.parse(await app.send({ command: JSON.stringify(command) }, ctx));
			assert.deepEqual(await send({ op: "connect", login }), {});
			const session = ids.session((JSON.parse(app.snapshot.value) as State).dashboardSession);
			const propose = async (limit: number) => {
				const {
					proposal: { id, title, summary, createdAt },
				} = await send({ op: "sessionLimit", limit });
				return { id, title, summary, createdAt };
			};
			const obsolete = await propose(5);
			assert.deepEqual(await send({ op: "cancel", id: obsolete.id }), {});
			return { session, obsolete, pending: await propose(6) };
		},
		context,
		{ principal },
	);

	const ask = (input: typeof obsolete) =>
		agentAsks(server.host, session, DashboardApproval, { input, why: "Review" }, context);
	const sessions = new Sessions({ value: server }, principal.person);
	const otherSession = await server.host.root((ctx) => sessions.dashboard(undefined, ctx), context);
	const other = await agentAsks(
		server.host,
		ids.session(otherSession),
		DashboardApproval,
		{ input: obsolete, why: "Other session" },
		context,
	);
	const stale = await ask(obsolete);
	const current = await ask(pending);
	const question = await agentAsks(
		server.host,
		session,
		Question,
		{ input: { question: "Keep me open?" }, why: "Unrelated" },
		context,
	);
	await server.host.root(
		async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			const waiting = async () =>
				new Set((await inbox.actionablePage({ limit: 10 }, ctx)).rows.map((r) => r.request));
			async function closed(request: typeof stale) {
				const view = await ctx.get(RequestOutcomeOf, { request });
				const result = await until(
					view.outcome,
					(o) => o.kind !== "open",
					withAbortSignal(AbortSignal.timeout(30000), ctx),
				);
				assert.equal(result.kind, "declined");
				assert.match(result.why ?? "", /no longer pending/i);
			}
			await closed(stale);
			const app = await ctx.get(Dashboard, {});
			await until(app.snapshot, (x) => !!x, ctx);
			assert.deepEqual(await waiting(), new Set([question, other, current]));
			assert.equal(JSON.parse(app.snapshot.value).proposal.id, pending.id);
			const approved = await app.send({ command: JSON.stringify({ op: "approve", id: pending.id }) }, ctx);
			assert.equal(JSON.parse(approved).applied, true);
			const history = await inbox.page({ closed: true, limit: 10 }, ctx);
			assert.equal(history.rows.find((r) => r.request === current)?.outcome?.kind, "resolved");
			// The receipt can arrive after the owner has already approved on the dashboard.
			await closed(await ask(pending));
			assert.deepEqual(await waiting(), new Set([question, other]));
			assert.equal(JSON.parse(app.snapshot.value).sessionLimit, 6);
		},
		context,
		{ principal },
	);
});
