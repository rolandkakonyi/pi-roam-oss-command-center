import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, RequestInbox, until } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { agentAsks, DESKTOP, ids, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { Dashboard, DashboardApp } from "../contract.ts";
import { DashboardApproval } from "../requests.ts";
import type { State } from "../state.ts";
import { mockDiscovery } from "./fixture.ts";
import { stage } from "./plugin.ts";

it("opens the dashboard as the owner and connects the native assistant to an empty inbox", async (t) => {
	const page = await openPage({ plugins: [await stage(t)], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const login = mockDiscovery(t);
	await page.open(`/?app=${DashboardApp}`);
	const b = page.browser;
	await b.wait("document.querySelector('#oss-login')");
	await b.type("#oss-login", login);
	await b.click('button[type="submit"]');
	await b.wait("document.querySelector('[data-composer-field]') || document.querySelector('[role=alert]')");
	assert.match(await b.text("body"), /Set up rules/);
	assert.equal(await b.evaluate("!!document.querySelector('[data-composer-field]')"), true);
	assert.deepEqual(b.errors, []);
});

it("moves a failed proposal to Inbox History with its reason only after the proposal is consumed", async (t) => {
	const page = await openPage({ plugins: [await stage(t)], as: owner, viewport: DESKTOP }, context);
	t.after(() => page.close(context));
	const { server, browser: b } = page;
	// Discovery lists the issue, but it is gone when the approval revalidates it.
	const now = new Date().toISOString();
	const login = mockDiscovery(t, [
		{
			id: "I",
			number: 14,
			title: "Search resets",
			createdAt: now,
			updatedAt: now,
			comments: { nodes: [], totalCount: 0 },
			labels: { nodes: [] },
			participants: { nodes: [] },
			assignees: { nodes: [] },
		},
	]);
	const { request, why } = await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			await until(app.snapshot, (x) => !!x, ctx);
			const send = async (command: object) => JSON.parse(await app.send({ command: JSON.stringify(command) }, ctx));
			const state = () => JSON.parse(app.snapshot.value) as State;
			assert.deepEqual(await send({ op: "connect", login }), {});
			const rules = await send({ op: "rules", change: { op: "include", repo: `${login}/demo` } });
			assert.equal((await send({ op: "approve", id: rules.proposal.id })).applied, true);
			const session = ids.session(state().dashboardSession);
			const { proposal } = await send({ op: "publish", key: "repo#14", mutation: { kind: "reply", body: "Test" } });
			const request = await agentAsks(
				server.host,
				session,
				DashboardApproval,
				{ input: proposal, why: "Review" },
				context,
			);
			const inbox = await ctx.get(RequestInbox, {});
			const waiting = async () => (await inbox.actionablePage({ limit: 5 }, ctx)).rows;
			// Suspension rejects the same approval before it can consume the proposal.
			const auth = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }), { times: 1 });
			assert.match((await send({ op: "refresh" })).error, /authentication unavailable/);
			auth.mock.restore();
			assert.match((await send({ op: "approve", id: proposal.id })).error, /Reconnect/);
			assert.equal(state().proposal?.id, proposal.id);
			assert.equal((await waiting())[0].request, request);
			assert.deepEqual(await send({ op: "connect", login }), {});
			const result = await send({ op: "approve", id: proposal.id });
			assert.match(result.error, /This item changed/);
			assert.equal(state().proposal, undefined);
			assert.deepEqual(await waiting(), []);
			const [row] = (await inbox.page({ closed: true, limit: 5 }, ctx)).rows;
			assert.equal(row.request, request);
			assert.equal(row.outcome?.kind, "declined");
			assert.equal(row.outcome.why, `Automatically closed by OSS Command Center: ${result.error}`);
			return { request, why: row.outcome.why };
		},
		context,
		{ principal: page.as },
	);
	await page.open(`/?app=${CodingApp}`);
	await b.wait("document.querySelector('[data-coding-inbox-entry]')");
	await b.click("[data-coding-inbox-entry]");
	const history = '[data-coding-inbox] [role="tab"]:last-of-type';
	await b.wait(`document.querySelector('${history}')?.textContent.includes('History')`);
	await b.click(history);
	const row = `[data-coding-inbox-row="${request}"]`;
	await b.wait(`document.querySelector('${row}')`);
	await b.evaluate(`document.querySelector('${row}').click()`);
	await b.wait(
		`document.querySelector('[data-coding-inbox-detail="${request}"]')?.textContent.includes(${JSON.stringify(why)})`,
	);
	assert.deepEqual(b.errors, []);
});
