import {
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	sleep,
	str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, People, ServerRuntime, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { admitAgent, settleApproval } from "./agent-access.ts";
import { parseCommand } from "./commands.ts";
import { Agent, Dashboard } from "./contract.ts";
import { command, detail, fromAgent, reason, recordFailure, roleOf, services, tick } from "./engine.ts";
import { authError } from "./github.ts";
import { type Data, empty } from "./operations.ts";
import { dashboard } from "./plugin.ts";
import { DashboardApproval } from "./requests.ts";
import { Sessions } from "./sessions.ts";

const Stored = dashboard.document("portfolio", {
	schema: obj({ data: str() }),
	version: 1,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ data: JSON.stringify(empty()) }),
});
const Store = dashboard.local("store", {
	version: 2,
	params: {},
	members: {
		owner: str(),
		snapshot: str(),
		execute: method(
			obj({ input: str(), session: str(), key: str() }),
			obj({ response: str(), consumed: opt(obj({ session: str(), id: str() })) }),
		),
	},
});
type Context = Ctx<PiRoamPrincipal>;
const period = 15 * 60 * 1000;

export default defineFacet((host, facet) => {
	serveRequestTypes(facet, [DashboardApproval]);
	// Let owner decisions settle their exact outcome before the monitor closes leftover cards.
	let sending = 0;
	host.serve(
		Store,
		(_params, self) => {
			const stored = self.document(Stored);
			const people = self.get(People, {});
			const runtime = self.registry(ServerRuntime);
			const owner = self.writable("");
			const snapshot = self.derive([stored], ([{ data }]) => JSON.stringify((JSON.parse(data) as Data).state));
			// One writer for the browser, dashboard agent and background refresh. Never hold a document transaction over I/O.
			let tail: Promise<void> = Promise.resolve();
			let lastAttempt = 0;
			function execute(
				run: (data: Data, svc: ReturnType<typeof services>) => Promise<unknown>,
				ctx: Context,
				background = false,
			) {
				const step = tail.then(async () => {
					ctx.abortSignal?.throwIfAborted();
					const primary = await people.owner({}, ctx);
					const data = JSON.parse(stored.value.data) as Data;
					const { proposal, dashboardSession } = data.state;
					const svc = services(new Sessions(runtime, primary.person));
					let result: unknown;
					try {
						result = await run(data, svc);
					} catch (e) {
						if (background || reason(e) === authError) recordFailure(data, e);
						result = { error: reason(e) };
					}
					const json = JSON.stringify(data);
					if (json !== stored.value.data)
						await stored.change((d) => {
							d.data = json;
						}, ctx);
					// A failed approval can consume the proposal. Report only this write's transition,
					// not a later snapshot that may already contain the next proposal.
					const response = JSON.stringify(result ?? {});
					return proposal && !data.state.proposal
						? { response, consumed: { session: dashboardSession, id: proposal.id } }
						: { response };
				});
				tail = step.then(
					() => {},
					() => {},
				);
				return step;
			}
			self.onLive(async (ctx) => {
				const primary = await people.owner({}, ctx);
				owner.set(primary.person);
				const sessions = new Sessions(runtime, primary.person);
				for (;;) {
					const saved = snapshot.value;
					let state = JSON.parse(saved) as Data["state"];
					if (state.dashboardSession && !sending) {
						try {
							await sessions.reconcileApprovals(state, () => !sending && snapshot.value === saved, ctx);
						} catch (e) {
							ctx.abortSignal?.throwIfAborted();
							reportError("OSS Command Center: could not reconcile approval cards", e);
						}
						if (snapshot.value !== saved) state = JSON.parse(snapshot.value) as Data["state"];
					}
					const recent = Math.max(Date.parse(state.lastSync) || 0, lastAttempt);
					const due = !!state.login && !state.suspended && Date.now() - recent >= period;
					if (due || state.jobs.length || state.queue.length) {
						await execute(
							async (data, svc) => {
								if (due) lastAttempt = Date.now();
								await tick(data, svc, ctx, due);
							},
							ctx,
							true,
						);
					}
					await sleep(15000, ctx);
				}
			});
			return {
				owner: self.derive([owner], ([value]) => value),
				snapshot,
				execute: ({ input, session, key }, ctx) =>
					execute(async (data, svc) => {
						if (session) return fromAgent(data, session, input, svc, ctx);
						if (key) return detail(data, key, svc);
						const cmd = parseCommand(input);
						return command(data, cmd, svc, ctx);
					}, ctx),
			};
		},
		{ untraced: true },
	);
	contribute(host, dashboard.id("monitor"), (self) => {
		self.get(Store, {});
	});

	host.serve(
		Dashboard,
		(_params, principal, _admitted, self) => {
			const store = self.get(Store, {});
			const people = self.get(People, {});
			async function check(ctx: Context) {
				if (principal.kind !== "person" || principal.person !== (await people.owner({}, ctx)).person)
					throw forbidden("Only the local Pi owner can open this dashboard.");
			}
			return {
				snapshot: self.derive([store.owner, store.snapshot], ([owner, snapshot]) =>
					principal.kind === "person" && principal.person === owner ? snapshot : "",
				),
				send: async ({ command: input }, ctx) => {
					await check(ctx);
					sending++;
					try {
						const { response, consumed } = await store.execute({ input, session: "", key: "" }, ctx);
						if (consumed) {
							const { error } = JSON.parse(response);
							const decision =
								error !== undefined
									? { error }
									: parseCommand(input).op === "approve"
										? "approved"
										: "cancelled";
							await settleApproval(ctx, consumed.session, consumed.id, decision);
						}
						return response;
					} finally {
						sending--;
					}
				},
				detail: async ({ key }, ctx) => {
					await check(ctx);
					if (!key) throw forbidden("Select an item.");
					return (await store.execute({ key, input: "", session: "" }, ctx)).response;
				},
			};
		},
		{ admit: admitOwner, untraced: true },
	);

	host.serve(
		Agent,
		(_params, principal, _admitted, self) => {
			if (principal.kind !== "worker") throw forbidden("Only a session worker may use this interface.");
			const store = self.get(Store, {});
			const session = principal.session;
			return {
				role: self.derive([store.snapshot], ([snapshot]) => roleOf(JSON.parse(snapshot), session)),
				run: async ({ input }, ctx) => (await store.execute({ session, input, key: "" }, ctx)).response,
			};
		},
		{ admit: admitAgent, untraced: true },
	);
});
