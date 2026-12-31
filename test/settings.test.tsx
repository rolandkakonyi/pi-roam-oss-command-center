import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { Repo } from "../model.ts";
import { initialRules, propose } from "../rules.ts";
import { Settings } from "../settings.tsx";

it("previews a visual rule without applying it and lets the maintainer inspect excluded repositories", async () => {
	const page = await componentPage();
	const repo: Repo = {
		id: "R",
		owner: "Alice",
		name: "example",
		stars: 0,
		forks: 0,
		topics: [],
		language: "",
		permission: "ADMIN",
		archived: false,
		fork: false,
		template: false,
		updatedAt: "2026-03-01T00:00:00Z",
	};
	const changes: unknown[] = [];
	const state = initialRules();
	const sessionProps = { limit: 3, changeLimit: (limit: number) => changes.push(limit) };
	page.render(
		<Settings {...sessionProps} login="alice" state={state} repos={[repo]} propose={(c) => changes.push(c)} />,
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Add rule" }));
	await page.user.type(await page.screen.findByLabelText("Rule name"), "Owned projects");
	await page.user.click(page.screen.getByRole("combobox", { name: "Retention" }));
	await page.user.click(await page.screen.findByRole("option", { name: "Keep after first match" }));
	await page.user.click(page.screen.getByRole("button", { name: "Preview rule" }));
	const { next } = propose(state, [repo], "alice", "2026-03-01T01:00:00Z", changes[0]);
	assert.equal(next.config.rules[0].retention, "once");
	assert.equal(next.matches.R.included, true);
	assert.equal(state.config.rules.length, 0);
	await page.user.click(page.screen.getByText("Alice/example · Excluded"));
	await page.user.click(await page.screen.findByRole("button", { name: "Include" }));
	assert.deepEqual(changes[1], { op: "include", repo: "Alice/example" });
	const pending = propose(next, [repo], "alice", "2026-03-01T02:00:00Z", {
		op: "remove",
		name: "Owned projects",
	}).next;
	page.render(
		<Settings {...sessionProps} login="alice" state={pending} repos={[repo]} propose={(c) => changes.push(c)} />,
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Stop after work" }));
	assert.deepEqual(changes[2], { op: "resolve", repo: "Alice/example", action: "finish" });
	await page.user.click(page.screen.getByRole("button", { name: "Revise rules" }));
	await page.screen.findByLabelText("Rule name");
});
