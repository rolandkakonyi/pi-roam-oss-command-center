// Exercise the real viewport switch, input controls and command boundary without accessing a maintainer’s GitHub account.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { Inbox } from "../inbox.tsx";
import { ItemPane, ReplyDrafts } from "../item-pane.tsx";
import type { Detail, Item, Repo } from "../model.ts";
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
async function render(initial: State, phone = false, detail: Partial<Detail> = {}) {
	const page = await componentPage(phone ? { viewport: { phone: true, width: 390, height: 844 } } : {});
	const commands: Command[] = [];
	function Host() {
		const [state, setState] = useState(initial);
		return (
			<Inbox
				state={state}
				requestedReview="reply-id"
				error=""
				busy={false}
				panel={<p>Assistant conversation</p>}
				openSession={() => {}}
				readDraft={async (key) => `Thanks for reporting ${key}.`}
				detail={async (key) => ({
					item: state.items.find((i) => i.key === key)!,
					status: "OPEN",
					body: `Details of ${key}`,
					comments: [],
					diff: "",
					checks: [],
					truncated: false,
					...detail,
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
								review: { open: "Review reply", confirm: "Post public reply" },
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
	await waitFor(() =>
		assert.match(screen.getByRole("region", { name: "Item details" }).textContent ?? "", /Details of R#1/),
	);
	assert.deepEqual(commands, [
		{ op: "navigate", view: { section: "inbox", filter: "", repoId: "", selected: ["R#1"] } },
	]);
});

it("renders Markdown, links to the PR and shows full counts with the collapsed diff", async () => {
	const pr = { ...bot, dependabot: false, url: "https://github.com/Alice/sample/pull/2" };
	const { screen, user, commands } = await render(
		{
			...dashboard(),
			items: [pr],
			jobs: [
				{
					key: pr.key,
					task: pr,
					session: "work",
					project: "project",
					folder: "/tree",
					head: pr.head,
					action: "review",
					status: "idle",
					updatedAt: now,
				},
			],
		},
		false,
		{
			body: '## Changes\n\n- **Fixed** a bug in `save()`\n\n![Example](https://example.org/pixel)\n\n<img src="https://example.org/image" alt="Photo">',
			comments: [
				{
					author: "alex",
					createdAt: now,
					url: `${pr.url}#comment`,
					body: "[Read the docs](https://example.org/docs)\n\n> Looks good",
				},
			],
			stats: { additions: 12, deletions: 10, changedFiles: 2 },
			diff: "+one line",
			truncated: true,
		},
	);
	await user.click(await screen.findByText(pr.title));
	await screen.findByRole("heading", { name: "Changes" });
	const pane = screen.getByRole("region", { name: "Item details" });
	assert.ok(screen.getByText("Fixed").closest("li"));
	assert.ok(screen.getByText("save()").closest("code"));
	assert.ok(screen.getByText("Looks good").closest("blockquote"));
	assert.equal(pane.querySelector("img"), null);
	assert.equal(screen.getByRole("link", { name: "Read the docs" }).getAttribute("href"), "https://example.org/docs");
	for (const name of ["Alice/sample #2", "GitHub"]) {
		const link = screen.getByRole("link", { name });
		assert.equal(link.getAttribute("href"), pr.url);
		assert.equal(link.getAttribute("target"), "_blank");
	}
	const diff = screen.getByText("Diff");
	assert.match(diff.textContent ?? "", /\+12\s*−10\s*\(2 files\)/);
	assert.ok(!diff.closest("details")?.open);
	await user.click(diff);
	assert.ok(screen.getByText("+one line").closest("pre"));
	await user.click(screen.getByText("Session options"));
	const fresh = screen.getByRole("checkbox", { name: "Start a new work session instead of resuming" });
	const label = fresh.closest("label")!;
	assert.ok(label.clientHeight < 2 * Number.parseFloat(getComputedStyle(label).lineHeight));
	await user.click(fresh);
	await user.click(screen.getByRole("button", { name: "Review" }));
	assert.deepEqual(commands.at(-1), { op: "work", key: pr.key, action: "review", fresh: true });
});

it("waits for the displayed revision, avoids duplicate reads and preserves unsent text", async () => {
	const page = await componentPage();
	const { screen, user } = page;
	const state = dashboard();
	const first = { ...bot, dependabot: false };
	const latest = { ...first, head: "new", title: "Fresh title" };
	const pending = Promise.withResolvers<Detail>();
	const superseded = Promise.withResolvers<Detail>();
	let reads = 0;
	const show = (item: Item, completed?: State["completed"]) =>
		page.render(
			<ReplyDrafts>
				<ItemPane
					key={item.key}
					item={item}
					repo={repo}
					state={{ ...state, items: completed ? [] : [item], completed }}
					busy={false}
					send={async () => {}}
					openSession={() => {}}
					select={() => {}}
					close={() => {}}
					readDraft={async () => ""}
					detail={async () => {
						reads++;
						if (item.head === "newer") return superseded.promise;
						return item === first
							? pending.promise
							: {
									item,
									status: "OPEN",
									body: "Updated discussion",
									comments: [],
									diff: "",
									checks: [],
									truncated: false,
								};
					}}
				/>
			</ReplyDrafts>,
		);
	show(first);
	await screen.findByText("Loading conversation…");
	const review = () => screen.getByRole("button", { name: "Review" }) as HTMLButtonElement;
	assert.ok(review().disabled);
	await user.click(screen.getByText("Reply or merge on GitHub"));
	await user.type(screen.getByRole("textbox", { name: "Public reply" }), "Draft");
	assert.ok((screen.getByRole("button", { name: "Preview reply" }) as HTMLButtonElement).disabled);
	// StrictMode replays mount effects. The new snapshot must not trigger another read.
	const mountReads = reads;
	show(latest);
	await screen.findByText(latest.title);
	pending.resolve({
		item: latest,
		status: "OPEN",
		body: "Latest",
		comments: [],
		diff: "",
		checks: [],
		truncated: false,
	});
	await screen.findByText("Latest");
	assert.ok(!review().disabled);
	assert.equal(reads, mountReads);
	await screen.findByText(/changed since you started/);
	assert.equal((screen.getByRole("textbox", { name: "Public reply" }) as HTMLTextAreaElement).value, "Draft");
	const next = { ...latest, head: "newer" };
	show(next);
	await waitFor(() => assert.equal(reads, mountReads + 1));
	// Another inspector publishes a different revision before our own read returns.
	const newest = { ...next, head: "newest", title: "Newer snapshot" };
	show(newest);
	await screen.findByText(newest.title);
	superseded.resolve({
		item: next,
		status: "OPEN",
		body: "Outdated",
		comments: [],
		diff: "",
		checks: [],
		truncated: false,
	});
	await waitFor(() => assert.ok(!review().disabled));
	assert.ok(!screen.queryByText("Outdated"));
	show(newest, { item: newest, status: "MERGED" });
	await screen.findByText(/pull request was merged/);
	assert.equal(screen.queryByRole("button", { name: "Review" }), null);
	assert.equal(screen.queryByText("Snooze"), null);
	assert.equal(screen.queryByText("Reply or merge on GitHub"), null);
	const unsent = screen.getByRole("textbox", { name: "Unsent reply" }) as HTMLTextAreaElement;
	assert.ok(unsent.readOnly);
	assert.equal(unsent.value, "Draft");
	assert.equal(reads, mountReads + 2);
});

it("keeps a closed issue visible with its GitHub link and no actions", async () => {
	const state = dashboard();
	state.items = [];
	state.view.selected = [issue.key];
	state.completed = { item: issue, status: "CLOSED" };
	const { screen } = await render(state);
	await screen.findByText(/issue was closed/);
	assert.equal(screen.getByRole("link", { name: "GitHub" }).getAttribute("href"), issue.url);
	assert.equal(screen.queryByRole("button", { name: "Investigate" }), null);
	assert.equal(screen.queryByText("Reply or close on GitHub"), null);
	assert.equal(screen.queryByText("Loading conversation…"), null);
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
	await waitFor(() =>
		assert.match(screen.getByRole("region", { name: "Item details" }).textContent ?? "", /Details of R#1/),
	);
	assert.equal(screen.getByRole("link", { name: "Alice/sample #1" }).getAttribute("href"), issue.url);
	assert.ok(!screen.queryByText("Diff"));
	await user.click(screen.getByText("Reply or close on GitHub"));
	await user.type(screen.getByRole("textbox", { name: "Public reply" }), "Reproduced!");
	await user.click(screen.getByRole("button", { name: "Preview reply" }));
	const approve = await screen.findByRole("button", { name: "Post public reply" });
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
	await screen.findByRole("button", { name: "Post public reply" });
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
	await user.click(screen.getByRole("button", { name: "Review unused worktrees" }));
	assert.deepEqual(commands.at(-1), { op: "reviewWorktrees" });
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

it("keeps phone drafts per item and puts secondary actions behind More", async () => {
	const { user, screen, commands } = await render(
		{ ...dashboard(), items: [issue, { ...issue, number: 4, key: "R#4", title: "Second issue" }] },
		true,
	);
	const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
	await user.click(await screen.findByText(issue.title));
	const detail = await screen.findByRole("region", { name: "Item details" });
	await waitFor(() => assert.match(detail.textContent ?? "", /Details of R#1/));
	const heading = screen.getByRole("heading", { name: "Conversation" });
	assert.ok(heading.getBoundingClientRect().bottom < window.innerHeight);
	assert.ok(screen.getByRole("button", { name: "Reply" }).getBoundingClientRect().height >= 44);
	assert.equal(screen.queryByText("Snooze"), null);
	await click("More");
	await screen.findByText("Snooze");
	await screen.findByRole("button", { name: "Review closure" });
	await click("Reply");
	await user.type(await screen.findByRole("textbox", { name: "Public reply" }), "Unsent draft");
	await click("Back to list");
	await user.click(await screen.findByText("Second issue"));
	await click("Reply");
	const field = () => screen.getByRole("textbox", { name: "Public reply" }) as HTMLTextAreaElement;
	assert.equal(field().value, "");
	await click("Back to list");
	await user.click(await screen.findByText(issue.title));
	await click("Reply");
	assert.equal(field().value, "Unsent draft");
	assert.ok(commands.every((c) => c.op === "navigate"));
});

it("filters by author and repository, removes chips and selects rows explicitly on phones", async () => {
	const { user, screen, commands } = await render(dashboard(), true);
	const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
	await screen.findByText(issue.title);
	assert.equal(screen.queryByRole("checkbox"), null);
	await click("Filters");
	await user.click(await screen.findByRole("combobox", { name: "Filter by author" }));
	await user.click(await screen.findByRole("option", { name: "External" }));
	await user.click(await screen.findByRole("combobox", { name: "Filter by repository" }));
	await user.click(await screen.findByRole("option", { name: "Alice/sample" }));
	await click("Done");
	await click("Remove author filter");
	await click("Remove repository filter");
	await click("Select");
	await screen.findByRole("checkbox", { name: "Select all matching items" });
	await user.click(screen.getByText(issue.title));
	await screen.findByText("1 selected");
	assert.equal(screen.queryByRole("region", { name: "Item details" }), null);
	await click("Done");
	assert.equal(screen.queryByRole("checkbox"), null);
	assert.ok(commands.every((c) => c.op === "navigate"));
});

it("uses the theme’s selection color for the inbox stripe, independently of information colors", async () => {
	const { user, screen } = await render(dashboard(), true);
	await user.click(await screen.findByRole("button", { name: "Select" }));
	const title = screen.getByText(issue.title);
	const row = title.closest<HTMLElement>("[data-picked]");
	assert.ok(row);
	const selected = "rgb(102, 51, 153)";
	row.style.setProperty("--semantic-color-background-fill-selected", selected);
	row.style.setProperty("--semantic-color-border-information", "teal");
	await user.click(title);
	await screen.findByText("1 selected");
	assert.ok(getComputedStyle(row).boxShadow.includes(selected));
	await user.click(title);
	await waitFor(() => assert.equal(getComputedStyle(row).boxShadow, "none"));
});

it("switches between detail and assistant on phones without losing the selected issue", async () => {
	const { screen, user, commands } = await render(dashboard(), true);
	await user.click(await screen.findByText(issue.title));
	await screen.findByRole("region", { name: "Item details" });
	await user.click(screen.getByRole("button", { name: "Assistant" }));
	await screen.findByText("Assistant conversation");
	await user.click(screen.getByRole("button", { name: "Assistant options" }));
	await screen.findByRole("menuitem", { name: "Open in Coding" });
	await user.click(screen.getByRole("menuitem", { name: "New session" }));
	assert.deepEqual(commands.at(-1), { op: "session" });
	assert.ok(!screen.queryByRole("region", { name: "Item details" }));
	await user.click(screen.getByRole("button", { name: "Back to dashboard" }));
	await user.click(await screen.findByRole("button", { name: "Investigate" }));
	assert.deepEqual(commands.at(-1), { op: "work", key: "R#1", action: "investigate" });
	await user.click(screen.getByRole("button", { name: "Back to list" }));
	await screen.findByRole("button", { name: /Save the draft/ });
	await user.click(screen.getByRole("combobox", { name: "Dashboard section" }));
	await user.click(await screen.findByRole("option", { name: "Notifications" }));
	await screen.findByText("No notifications");
});
