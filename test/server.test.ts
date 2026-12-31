import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { ids, owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Agent, Dashboard } from "../contract.ts";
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
