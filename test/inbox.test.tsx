// Exercise the real viewport switch, input controls and command boundary without accessing a maintainer’s GitHub account.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { Inbox } from "../inbox.tsx";
import type { Item, Repo } from "../model.ts";
import { evaluate, initialRules } from "../rules.ts";
import type { Command, State } from "../state.ts";

const now = new Date().toISOString();
const repo: Repo = {
	id: "R",
	name: "sample",
	owner: "Alice",
	stars: 3,
	forks: 0,
	topics: [],
	language: "TypeScript",
	permission: "ADMIN",
	archived: false,
	fork: false,
	template: false,
	updatedAt: now,
};
const issue: Item = {
	key: "R#1",
	repoId: "R",
	number: 1,
	kind: "issue",
	title: "Save the draft",
	author: "bob",
	url: "https://github.com/Alice/sample/issues/1",
	updatedAt: now,
	createdAt: now,
	labels: ["bug"],
	involved: true,
	lastActor: "bob",
	comments: 0,
	draft: false,
	head: "",
	external: true,
	dependabot: false,
	mergeState: "",
	review: "",
	checks: "",
	linked: [],
};
const bot: Item = {
	...issue,
	key: "R#2",
	number: 2,
	kind: "pr",
	head: "abc",
	title: "Bump example to 4.0",
	external: false,
	dependabot: true,
	author: "dependabot[bot]",
};
function dashboard(): State {
	const rules = initialRules();
	rules.config.include = ["alice/sample"];
	return {
		login: "Alice",
		dashboardSession: "assistant",
		repos: [repo],
		rules: evaluate(rules, [repo], "Alice", now),
		items: [issue, bot],
		jobs: [],
		queue: [],
		snoozes: {},
		alerts: [],
		stars: {},
		lastSync: now,
		error: "",
		suspended: false,
		view: { section: "inbox", filter: "", repoId: "", selected: [] },
	};
}
async function render(initial: State, phone = false) {
	const page = await componentPage(phone ? { viewport: { phone: true, width: 390, height: 844 } } : {});
	const commands: Command[] = [];
	function Host() {
		const [state, setState] = useState(initial);
		return (
			<Inbox
				state={state}
				error=""
				busy={false}
				panel={<p>Assistant conversation</p>}
				openSession={() => {}}
				readDraft={async (key) => `Thanks for reporting ${key}.`}
				detail={async (key) => ({
					body: `Details of ${key}`,
					comments: [],
					diff: "",
					checks: [],
					truncated: false,
				})}
				send={async (command) => {
					commands.push(command);
					if (command.op === "navigate") setState({ ...state, view: command.view });
					if (command.op === "publish")
						setState({
							...state,
							proposal: {
								id: "reply-id",
								title: "Post reply?",
								summary: "Alice/sample#1\nReproduced!",
								createdAt: now,
							},
						});
				}}
			/>
		);
	}
	page.render(<Host />);
	return { ...page, commands };
}

it("lets the maintainer choose a GitHub CLI identity on first launch", async () => {
	const { user, screen, commands } = await render({
		...dashboard(),
		login: "",
		repos: [],
		items: [],
		lastSync: "",
		dashboardSession: "",
	});
	await screen.findByText("OSS Command Center");
	await user.type(await screen.findByLabelText("GitHub username (optional)"), "Alice");
	await user.click(screen.getByRole("button", { name: "Connect GitHub" }));
	assert.deepEqual(commands, [{ op: "connect", login: "Alice" }]);
});

it("restores only the pinned account when suspended", async () => {
	const { user, screen, commands } = await render({ ...dashboard(), suspended: true });
	await user.click(await screen.findByRole("button", { name: "Reconnect @Alice" }));
	assert.ok(!screen.queryByRole("textbox"));
	assert.deepEqual(commands, [{ op: "connect", login: "Alice" }]);
});

it("opens an unread item from an assistant suggestion without initiating work", async () => {
	const { user, screen, commands } = await render({
		...dashboard(),
		alerts: [{ id: "one", key: issue.key, at: now, read: false, text: "Alice/sample#1: New issue" }],
	});
	await user.click(await screen.findByRole("button", { name: "Open issue" }));
	await screen.findByText("Details of R#1");
	assert.deepEqual(commands, [
		{ op: "navigate", view: { section: "inbox", filter: "", repoId: "", selected: ["R#1"] } },
	]);
});

it("shares a typed filter with the session and requests approval before publishing", async () => {
	const { user, screen, commands } = await render(dashboard());
	await user.type(await screen.findByPlaceholderText("Search inbox"), "draft");
	await waitFor(() => assert.ok(commands.length));
	assert.deepEqual(commands[0], {
		op: "navigate",
		view: { section: "inbox", filter: "draft", repoId: "", selected: [] },
	});
	await user.click(screen.getByText(issue.title));
	await screen.findByText("Details of R#1");
	await user.click(screen.getByText("Reply or close on GitHub"));
	await user.type(screen.getByRole("textbox", { name: "Public reply" }), "Reproduced!");
	await user.click(screen.getByRole("button", { name: "Preview reply" }));
	const approve = await screen.findByRole("button", { name: "Approve" });
	assert.deepEqual(commands.slice(1), [
		{ op: "navigate", view: { section: "inbox", filter: "draft", repoId: "", selected: ["R#1"] } },
		{ op: "publish", key: "R#1", mutation: { kind: "reply", body: "Reproduced!" } },
	]);
	await user.click(approve);
	assert.deepEqual(commands.at(-1), { op: "approve", id: "reply-id" });
});

it("opens a completed draft for editing without replacing text or bypassing preview", async () => {
	const { user, screen, commands } = await render({
		...dashboard(),
		jobs: [
			{
				key: issue.key,
				task: issue,
				status: "idle",
				session: "work",
				project: "project",
				folder: "/tree",
				head: "",
				action: "draft",
				updatedAt: now,
			},
		],
	});
	await user.click(await screen.findByText(issue.title));
	const insert = await screen.findByRole("button", { name: "Use agent draft" });
	await user.click(insert);
	const field = await screen.findByRole("textbox", { name: "Public reply" });
	assert.equal((field as HTMLTextAreaElement).value, "Thanks for reporting R#1.");
	await user.type(field, " Reproduced!");
	assert.equal((insert as HTMLButtonElement).disabled, true);
	assert.deepEqual(
		commands.map((c) => c.op),
		["navigate"],
	);
	await user.click(screen.getByRole("button", { name: "Preview reply" }));
	assert.deepEqual(commands.at(-1), {
		op: "publish",
		key: issue.key,
		mutation: { kind: "reply", body: "Thanks for reporting R#1. Reproduced!" },
	});
	await screen.findByRole("button", { name: "Approve" });
});

it("drills into Trending counts by author without mixing in Dependabot or losing the repo filter", async () => {
	const mine = { ...bot, key: "R#3", number: 3, title: "My PR", author: "alice", dependabot: false };
	const external = { ...mine, key: "R#4", number: 4, title: "Contributor PR", author: "bob", external: true };
	const { screen, user, commands } = await render({
		...dashboard(),
		items: [issue, mine, external, { ...bot, checks: "FAILURE" }],
	});
	await screen.findByRole("button", { name: /PR Mine .*My PR/ });
	await screen.findByRole("button", { name: /Issue External .*Save the draft/ });
	await user.click(screen.getByRole("button", { name: "Trending" }));
	await screen.findByRole("button", { name: "External · 1 issue · 1 PR" });
	await screen.findByRole("button", { name: "1 Dependabot" });
	await user.click(screen.getByRole("button", { name: "Mine · 0 issues · 1 PR" }));
	await screen.findByText(mine.title);
	assert.ok(!screen.queryByText(issue.title) && !screen.queryByText(bot.title) && !screen.queryByText(external.title));
	await user.click(screen.getByRole("combobox", { name: "Filter by author" }));
	await user.click(await screen.findByRole("option", { name: "External" }));
	await screen.findByText(external.title);
	await screen.findByText(issue.title);
	assert.ok(!screen.queryByText(mine.title) && !screen.queryByText(bot.title));
	assert.deepEqual(commands.at(-1), {
		op: "navigate",
		view: { section: "inbox", repoId: repo.id, filter: "", selected: [], authorship: "external" },
	});
	await user.click(screen.getByText(issue.title));
	const pane = await screen.findByRole("region", { name: "Item details" });
	assert.match(pane.textContent ?? "", /External/);
});

it("proposes a parallel limit in Settings and shows capacity on Work and blocked items", async () => {
	const { screen, user, commands } = await render({
		...dashboard(),
		sessionLimit: 1,
		jobs: [
			{
				key: bot.key,
				task: bot,
				session: "active",
				project: "project",
				folder: "/tree",
				head: bot.head,
				action: "review",
				status: "working",
				updatedAt: now,
			},
		],
	});
	await user.click(await screen.findByText(issue.title));
	await screen.findByText(/Parallel session limit reached/);
	assert.equal((screen.getByRole("button", { name: "Investigate" }) as HTMLButtonElement).disabled, true);
	await user.click(screen.getByRole("button", { name: "Work" }));
	await screen.findByText("1 active · Limit 1 · 0 queued");
	await user.click(screen.getByRole("button", { name: "Settings" }));
	const limit = await screen.findByRole("combobox", { name: "Parallel work sessions" });
	assert.equal(limit.textContent, "1");
	await user.click(limit);
	await user.click(await screen.findByRole("option", { name: "5" }));
	assert.deepEqual(commands.at(-1), { op: "sessionLimit", limit: 5 });
	assert.equal(limit.textContent, "1");
});

it("separates routine bot updates and excludes queued reviews from a new batch", async () => {
	const queued = { ...bot, title: "Queued update", key: "R#3", number: 3 };
	const { screen, user, commands } = await render({
		...dashboard(),
		items: [issue, bot, queued],
		queue: [{ key: queued.key, head: queued.head, group: "test" }],
	});
	await screen.findByText(issue.title);
	assert.ok(!screen.queryByText(bot.title));
	await user.click(screen.getByRole("button", { name: "Dependabot" }));
	await screen.findByText(bot.title);
	await user.click(screen.getByRole("button", { name: "Review available (1)" }));
	assert.deepEqual(commands.at(-1), { op: "batch", keys: ["R#2"] });
});

it("switches between detail and assistant on phones without losing the selected issue", async () => {
	const { screen, user, commands } = await render(dashboard(), true);
	await user.click(await screen.findByText(issue.title));
	await screen.findByRole("region", { name: "Item details" });
	await user.click(screen.getByRole("button", { name: "Assistant" }));
	await screen.findByText("Assistant conversation");
	assert.ok(!screen.queryByRole("region", { name: "Item details" }));
	await user.click(screen.getByRole("button", { name: "Hide assistant" }));
	await user.click(await screen.findByRole("button", { name: "Investigate" }));
	assert.deepEqual(commands.at(-1), { op: "work", key: "R#1", action: "investigate" });
	await user.click(screen.getByRole("button", { name: "Back to list" }));
	await screen.findByRole("button", { name: /Save the draft/ });
	await user.click(screen.getByRole("combobox", { name: "Dashboard section" }));
	await user.click(await screen.findByRole("option", { name: "Notifications" }));
	await screen.findByText("No notifications");
});
