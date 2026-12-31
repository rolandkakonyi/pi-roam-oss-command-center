import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { type TestContext, test } from "node:test";
import { authError, Github } from "../github.ts";
import type { Repo } from "../model.ts";
import { openCounts } from "../triage.ts";

const date = "2026-03-01T10:00:00Z";
const viewer = { login: "Avery" };
const repo: Repo = {
	id: "R-1",
	owner: "acme",
	name: "editor",
	permission: "WRITE",
	updatedAt: date,
	stars: 5,
	forks: 1,
	topics: ["editor"],
	language: "TypeScript",
	archived: false,
	fork: false,
	template: false,
};
const remote = {
	id: repo.id,
	name: repo.name,
	owner: { login: repo.owner },
	viewerPermission: repo.permission,
	visibility: "PUBLIC",
	isArchived: false,
	updatedAt: date,
	stargazerCount: 5,
	forkCount: 1,
	repositoryTopics: { nodes: [{ topic: { name: "editor" } }] },
	primaryLanguage: { name: "TypeScript" },
	isTemplate: false,
	isFork: false,
	squashMergeAllowed: true,
};
function page(nodes: unknown[], endCursor: string | null = null) {
	return { nodes, pageInfo: { endCursor, hasNextPage: endCursor !== null } };
}
const issue = {
	id: "I-1",
	number: 1,
	title: "Report",
	body: "Hi @avery",
	url: "https://github.com/acme/editor/issues/1",
	state: "OPEN",
	updatedAt: date,
	createdAt: date,
	author: { login: "contributor", __typename: "User" },
	comments: { nodes: [], totalCount: 0 },
	labels: { nodes: [{ name: "bug" }] },
	participants: { nodes: [] },
	assignees: { nodes: [] },
};
const review = {
	author: { login: "reviewer" },
	createdAt: date,
	body: "Looks good",
	url: "https://github.com/acme/editor/pull/2#review",
};
const pull = {
	...issue,
	id: "P-2",
	number: 2,
	body: "Changes",
	url: "https://github.com/acme/editor/pull/2",
	headRefOid: "abcd",
	additions: 13000,
	deletions: 7,
	changedFiles: 25,
	isDraft: false,
	mergeStateStatus: "CLEAN",
	reviewDecision: "APPROVED",
	reviewRequests: { nodes: [{ requestedReviewer: viewer }] },
	reviews: { totalCount: 1, nodes: [review] },
	commits: {
		nodes: [
			{
				commit: {
					statusCheckRollup: {
						state: "SUCCESS",
						contexts: page([
							{ name: "CI", conclusion: "SUCCESS" },
							{ context: "Style", state: "SUCCESS" },
						]),
					},
				},
			},
		],
	},
	closingIssuesReferences: {
		nodes: [
			{ number: 1, repository: { id: repo.id } },
			{ number: 3, repository: { id: "another" } },
		],
	},
};
const inbox = { repository: { ...remote, issues: page([issue]), pullRequests: page([pull]) } };
const current = { repository: { ...remote, pullRequest: pull } };

type Operation = { query: string; variables: Record<string, unknown> };
function fixture(t: TestContext, ...responses: (object | Response)[]) {
	const commands: string[][] = [];
	const requests: Operation[] = [];
	const diffs: string[] = [];
	const pin = "fixture-placeholder";
	t.mock.method(
		childProcess,
		"execFile",
		(
			cmd: string,
			args: string[],
			options: childProcess.ExecFileOptions,
			done: (err: Error | null, output: string) => void,
		) => {
			assert.equal(cmd, "gh");
			assert.ok(!options.shell);
			assert.ok(!options.env?.GH_TOKEN && !options.env?.GITHUB_TOKEN);
			commands.push(args);
			done(null, args[0] === "api" ? viewer.login : pin);
		},
	);
	t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
		const headers = new Headers(options.headers);
		assert.equal(headers.get("Authorization"), `Bearer ${pin}`);
		assert.equal(options.redirect, "error");
		if (options.body) {
			assert.equal(url, "https://api.github.com/graphql");
			const operation = JSON.parse(String(options.body)) as Operation;
			requests.push(operation);
			assert.equal(operation.query.split("{").length, operation.query.split("}").length);
		} else {
			assert.equal(headers.get("Accept"), "application/vnd.github.diff");
			diffs.push(url);
		}
		const response = responses.shift();
		assert.ok(response, "Unexpected request");
		return response instanceof Response ? response : Response.json({ data: { viewer, ...response } });
	});
	return { client: new Github(viewer.login), commands, requests, diffs };
}

test("onboarding discovers the active user; subsequent operations are pinned and paginated", async (t) => {
	const { client, commands, requests } = fixture(
		t,
		{},
		{ viewer: { ...viewer, repositories: page([remote, { ...remote, visibility: "PRIVATE" }], "more") } },
		{ viewer: { ...viewer, repositories: page([{ ...remote, id: "R-2", name: "tools", primaryLanguage: null }]) } },
	);
	assert.equal(await Github.active(), viewer.login);
	await client.verify();
	assert.deepEqual(await client.repos(), [repo, { ...repo, id: "R-2", name: "tools", language: "" }]);
	assert.deepEqual(commands, [
		["api", "--hostname", "github.com", "user", "--jq", ".login"],
		["auth", "token", "--hostname", "github.com", "--user", viewer.login],
	]);
	assert.match(requests[1].query, /privacy:PUBLIC/);
	assert.match(requests[1].query, /OWNER,COLLABORATOR,ORGANIZATION_MEMBER/);
	assert.equal(requests[2].variables.after, "more");
});

test("counts open work by pinned author, independent of repository owner or involvement", async (t) => {
	const author = { login: "aVeRy", __typename: "User" };
	const { client } = fixture(t, {
		repository: {
			...remote,
			issues: page([issue, { ...issue, number: 3, author }]),
			pullRequests: page([
				pull,
				{ ...pull, number: 4, author },
				{ ...pull, number: 5, author: { login: "dependabot", __typename: "Bot" } },
				{ ...pull, number: 6, author: null },
			]),
		},
	});
	assert.deepEqual(openCounts(await client.items(repo)), {
		mine: { issue: 1, pr: 1 },
		external: { issue: 1, pr: 2 },
		dependabot: 1,
	});
});

test("attention includes mentions, assignments, participation and review requests; issue and PR cursors advance independently", async (t) => {
	const { client, requests } = fixture(
		t,
		{ repository: { ...remote, issues: page([issue], "i2"), pullRequests: page([pull], "p2") } },
		{
			repository: {
				...remote,
				issues: page([{ ...issue, number: 4, body: "", participants: { nodes: [viewer] } }]),
				pullRequests: page([{ ...pull, number: 5, author: { login: "dependabot", __typename: "Bot" } }], "p3"),
			},
		},
		{
			repository: {
				...remote,
				pullRequests: page([
					{ ...pull, number: 6, reviewRequests: { nodes: [] }, assignees: { nodes: [viewer] } },
					{ ...pull, number: 7, reviewRequests: { nodes: [] } },
				]),
			},
		},
	);
	const items = await client.items(repo);
	assert.deepEqual(
		items.map((i) => [i.number, i.involved]),
		[
			[1, true],
			[2, true],
			[4, true],
			[5, true],
			[6, true],
			[7, false],
		],
	);
	assert.equal(items[0].key, "R-1#1");
	assert.equal(items[0].external, true);
	assert.equal(items[1].lastActor, "reviewer");
	assert.equal(items[1].comments, 1);
	assert.equal(items[1].checks, "SUCCESS");
	assert.equal(items[1].mergeState, "CLEAN");
	assert.deepEqual(items[1].linked, [1]);
	assert.ok(items[3].dependabot && !items[3].external);
	assert.deepEqual(
		requests.map(({ variables: v }) => [v.issues, v.pulls, v.i, v.p]),
		[
			[true, true, null, null],
			[true, true, "i2", "p2"],
			[false, true, null, "p3"],
		],
	);
});

test("detail includes GitHub review conversation, named checks and a bounded plain-text diff", async (t) => {
	const { client, diffs, requests } = fixture(t, inbox, current, new Response("x".repeat(300000)));
	const [, pr] = await client.items(repo);
	const detail = await client.detail(repo, pr);
	assert.deepEqual(detail.comments, [{ ...review, author: "reviewer" }]);
	assert.deepEqual(detail.checks, ["CI: SUCCESS", "Style: SUCCESS"]);
	assert.match(requests[1].query, /additions deletions changedFiles/);
	assert.deepEqual(detail.stats, { additions: 13000, deletions: 7, changedFiles: 25 });
	assert.equal(detail.diff.length, 256 * 1024);
	assert.ok(detail.truncated);
	assert.deepEqual(diffs, ["https://api.github.com/repos/acme/editor/pulls/2"]);
});

test("refreshes the PR revision for discussion reads without accepting it for a pending write", async (t) => {
	const changed = {
		repository: {
			...current.repository,
			pullRequest: { ...pull, headRefOid: "next", title: "New title", body: "Latest text" },
		},
	};
	const { client, requests } = fixture(t, inbox, changed, new Response("new diff"), changed);
	const [, pr] = await client.items(repo);
	const detail = await client.detail(repo, pr);
	assert.equal(detail.status, "OPEN");
	assert.equal(detail.item.head, "next");
	assert.equal(detail.item.title, "New title");
	assert.equal(detail.body, "Latest text");
	assert.equal(detail.diff, "new diff");
	await assert.rejects(client.mutate(repo, pr, { kind: "merge" }), /changed/);
	assert.ok(requests.every((r) => r.query.startsWith("query")));
});

test("reports completed items without requesting a patch or allowing work and writes", async (t) => {
	const merged = { repository: { ...current.repository, pullRequest: { ...pull, state: "MERGED" } } };
	const closed = { repository: { ...remote, issue: { ...issue, state: "CLOSED" } } };
	const { client, diffs, requests } = fixture(t, inbox, merged, merged, merged, closed, closed, closed);
	const [report, pr] = await client.items(repo);
	for (const item of [pr, report]) {
		const result = await client.detail(repo, item);
		assert.equal(result.status, item.kind === "pr" ? "MERGED" : "CLOSED");
		await assert.rejects(client.current(repo, item), /changed/);
		await assert.rejects(client.mutate(repo, item, { kind: "reply", body: "Stale" }), /changed/);
	}
	assert.deepEqual(diffs, []);
	assert.ok(requests.every((r) => r.query.startsWith("query")));
});

test("keeps discussion, checks and totals when GitHub declines a large diff", async (t) => {
	const { client } = fixture(t, inbox, current, new Response("not a patch", { status: 406 }));
	const [, pr] = await client.items(repo);
	const detail = await client.detail(repo, pr);
	assert.equal(detail.diff, "");
	assert.ok(detail.truncated);
	assert.equal(detail.stats?.changedFiles, 25);
	assert.equal(detail.comments[0].body, review.body);
	assert.equal(detail.checks.length, 2);
});

test("archived and permission-changed repositories block work while reads remain available", async (t) => {
	const archived = { repository: { ...current.repository, isArchived: true } };
	const { client } = fixture(
		t,
		inbox,
		archived,
		{ repository: { ...current.repository, viewerPermission: "READ" } },
		archived,
		new Response("patch"),
	);
	const [, pr] = await client.items(repo);
	await assert.rejects(client.current(repo, pr), /archived/);
	await assert.rejects(client.current(repo, pr), /permissions changed/);
	assert.equal((await client.detail(repo, pr)).diff, "patch");
});

test("authentication errors have one safe suspension signal for the server", async (t) => {
	const { client } = fixture(t, { viewer: { login: "different" } }, new Response("sensitive", { status: 401 }));
	await assert.rejects(client.verify(), { message: authError });
	await assert.rejects(client.verify(), { message: authError });
});

test("detail refuses a newly private repository before loading any diff", async (t) => {
	const { client, diffs } = fixture(t, inbox, { repository: { ...current.repository, visibility: "PRIVATE" } });
	const [, pr] = await client.items(repo);
	await assert.rejects(client.detail(repo, pr), /Public repository/);
	assert.deepEqual(diffs, []);
});

test("rechecks identity, visibility, archive status, stable IDs, permissions and exact item state before writing", async (t) => {
	const changed = [
		{ ...current, viewer: { login: "someone-else" } },
		...[
			{ visibility: "PRIVATE" },
			{ id: "different" },
			{ isArchived: true },
			{ viewerPermission: "READ" },
			...[
				{ state: "CLOSED" },
				{ headRefOid: "new" },
				{ updatedAt: "later" },
				{ mergeStateStatus: "BLOCKED" },
				{ commits: { nodes: [] } },
			].map((patch) => ({ pullRequest: { ...pull, ...patch } })),
		].map((patch) => ({ repository: { ...current.repository, ...patch } })),
	];
	const { client, requests } = fixture(t, inbox, ...changed);
	const [, pr] = await client.items(repo);
	for (const _ of changed)
		await assert.rejects(client.mutate(repo, pr, { kind: "merge" }), /authentication|changed|Public repository/);
	assert.ok(requests.every((r) => r.query.startsWith("query")));
});

test("mutations use validated node IDs, variable-bound text and an atomic expected head for merge", async (t) => {
	const { client, requests } = fixture(
		t,
		inbox,
		{ repository: { ...remote, issue } },
		{ addComment: { commentEdge: { node: { id: "C-1" } } } },
		{ repository: { ...remote, issue } },
		{ closeIssue: { issue: { closed: true } } },
		current,
		{ mergePullRequest: { pullRequest: { merged: true } } },
	);
	const [report, pr] = await client.items(repo);
	const body = 'user text with "quotes" and $variables';
	await client.mutate(repo, report, { kind: "reply", body });
	await client.mutate(repo, report, { kind: "close" });
	await client.mutate(repo, pr, { kind: "merge" });
	const writes = requests.filter((r) => r.query.startsWith("mutation"));
	assert.deepEqual(
		writes.map((r) => r.variables),
		[{ id: issue.id, body }, { id: issue.id }, { id: pull.id, head: pull.headRefOid, method: "SQUASH" }],
	);
	assert.ok(!writes[0].query.includes(body));
	assert.match(writes[2].query, /expectedHeadOid:\$head/);
});

test("rejects partial discovery and never returns diagnostic bodies or repeats failed writes", async (t) => {
	const { client, requests } = fixture(
		t,
		Response.json({
			data: { viewer: { ...viewer, repositories: page([remote]) } },
			errors: [{ message: "sensitive" }],
		}),
		inbox,
		current,
		new Response("sensitive", { status: 403 }),
	);
	await assert.rejects(client.repos(), /^Error: GitHub rejected the request. Check access and refresh.$/);
	const [, pr] = await client.items(repo);
	await assert.rejects(
		client.mutate(repo, pr, { kind: "merge" }),
		/^Error: GitHub returned HTTP 403. Check permissions and refresh.$/,
	);
	assert.equal(requests.filter((r) => r.query.startsWith("mutation")).length, 1);
});

test("a depleted budget halts pagination instead of accepting an incomplete snapshot", async (t) => {
	const { client, requests } = fixture(t, {
		viewer: { ...viewer, repositories: page([remote], "next") },
		rateLimit: { remaining: 5 },
	});
	await assert.rejects(client.repos(), /limit reached/);
	assert.equal(requests.length, 1);
});
