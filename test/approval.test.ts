import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, RequestInbox, until } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { Dashboard, DashboardApp } from "../contract.ts";
import { DashboardApproval } from "../requests.ts";
import { type State, sessionCapacity } from "../state.ts";
import { mockDiscovery } from "./fixture.ts";
import { stage } from "./plugin.ts";

it("reviews a limit proposed by the phone assistant in one native request sheet", async (t) => {
	const page = await openPage({ plugins: [await stage(t), TEST_MODEL_PROVIDER], as: owner, viewport: PHONE }, context);
	t.after(() => page.close(context));
	const { server, browser: b } = page;
	const login = mockDiscovery(t);
	const code = `return await tools.rolandkakonyi__oss_command_center__act({
		command: JSON.stringify({ op: "sessionLimit", limit: 5 })
	});`;
	await server.host.root(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		const script = [callAnswer("codemode", { code }), "Proposed."];
		await testModelProvider(server, { workspace, by: page.as, script }, ctx);
	}, context);

	async function clickButton(label: string) {
		const button = `[...document.querySelectorAll('button')].find(b => b.checkVisibility() && b.innerText.trim() === ${JSON.stringify(label)})`;
		await b.wait(button);
		await b.evaluate(`${button}.click()`);
	}
	await page.open(`/?app=${DashboardApp}`);
	await b.type("#oss-login", login);
	await b.click('button[type="submit"]');
	await clickButton("Assistant");
	await b.click("[data-providers-model-trigger]");
	await b.click('[data-providers-model="faux-1"]');
	await b.wait(`document.querySelector('[data-providers-model-trigger]')?.innerText.includes('faux-1')`);
	await b.type("[data-message]", "Propose a limit of five parallel sessions.");
	await b.click("[data-composer-send]");

	const review = "[data-transcript-session] [data-reveal-border] button";
	await b.wait(`document.querySelector('${review}')`);
	const decisions = () =>
		b.evaluate(`[...document.querySelectorAll('button')].filter(button => button.checkVisibility())
		.map(button => button.innerText.trim())
		.filter(label => ['Approve', 'Cancel', 'Review limit', 'Set limit to 5', 'Cancel proposal'].includes(label))`);
	assert.deepEqual(await decisions(), ["Review limit"]);
	await b.size(DESKTOP);
	await b.wait(`document.querySelector('nav[aria-label="Dashboard"]')`);
	assert.deepEqual(await decisions(), ["Review limit"]);
	await b.click('[aria-label="Hide assistant"]');
	await b.wait(`!document.querySelector('[data-transcript-session]')`);
	assert.deepEqual(await decisions(), ["Review limit"]);
	await b.size(PHONE);
	await b.wait(`document.querySelector('[aria-label="Dashboard section"]')`);
	await clickButton("Assistant");
	await b.wait(`document.querySelector('${review}')`);
	await b.click(review);
	const sheet = '[data-sheet-frame="drawer"]';
	const confirm = `${sheet} button[data-hierarchy="primary"]`;
	await b.wait(`document.querySelector('${confirm}')`);
	await b.settled(sheet);
	assert.match(await b.text(sheet), /Parallel work sessions: 3 → 5/);
	assert.equal(await b.text(confirm), "Set limit to 5");
	assert.equal(await b.text(`${sheet} button[data-hierarchy="secondary"]`), "Cancel proposal");
	assert.equal(await b.evaluate(`document.querySelectorAll('${sheet} button:not([data-sheet-close])').length`), 2);

	await server.host.root(
		async (ctx) => {
			const app = await ctx.get(Dashboard, {});
			await until(app.snapshot, (value) => !!value, ctx);
			const state = () => JSON.parse(app.snapshot.value) as State;
			const inbox = await ctx.get(RequestInbox, {});
			const waiting = async () => (await inbox.actionablePage({ limit: 5 }, ctx)).rows;
			const requests = await waiting();
			assert.equal(requests.length, 1);
			assert.equal(requests[0].type, DashboardApproval.name);
			assert.ok(state().proposal);
			assert.equal(sessionCapacity(state()).limit, 3);

			await b.click(confirm);
			await b.wait(
				`!document.querySelector('${sheet}') && document.querySelector('[data-transcript-session] [data-request-settled]')`,
			);
			assert.equal(state().sessionLimit, 5);
			assert.equal(state().proposal, undefined);
			assert.deepEqual(await waiting(), []);
			const [closed] = (await inbox.page({ closed: true, limit: 1 }, ctx)).rows;
			assert.equal(closed.request, requests[0].request);
			assert.equal(closed.outcome?.kind, "resolved");
		},
		context,
		{ principal: page.as },
	);

	assert.deepEqual(await decisions(), []);
	await b.click('[aria-label="Back to dashboard"]');
	await b.wait(`document.querySelector('[aria-label="Refresh GitHub"]')`);
	assert.deepEqual(await decisions(), []);
	await b.size(DESKTOP);
	await clickButton("Work");
	await b.wait(`document.body.innerText.includes('Limit 5')`);
	assert.deepEqual(b.errors, []);
});
