import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { DashboardApp } from "../contract.ts";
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
