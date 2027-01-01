import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { command, detail, fromAgent, refresh, tick } from "../engine.ts";
import type { Detail, Item, Repo } from "../model.ts";
import { empty } from "../operations.ts";
import { propose } from "../rules.ts";
import type { Command } from "../state.ts";

const login = "maintainer";
const now = "2026-03-19T15:00:00Z";
const repo: Repo = {
	id: "R",
	name: "project",
	owner: login,
	permission: "ADMIN",
	stars: 1,
	forks: 0,
	topics: [],
	language: "",
	archived: false,
	fork: false,
	template: false,
	updatedAt: now,
};
function pr(number: number, group = number): Item {
	return {
		key: `R#${number}`,
		repoId: "R",
		number,
		kind: "pr",
		head: "a".repeat(40),
		createdAt: now,
		updatedAt: now,
		title: `Bump test-${group} from 1 to 2`,
		author: "dependabot",
		url: "",
		labels: [],
		involved: false,
		lastActor: "",
		comments: 0,
		draft: false,
		external: false,
		dependabot: true,
		mergeState: "CLEAN",
		review: "",
		checks: "SUCCESS",
		linked: [],
	};
}
const ctx = BACKGROUND_CONTEXT as Parameters<typeof command>[3];
function fixture(items: Item[]) {
	const data = empty();
	Object.assign(data.state, {
		login,
		dashboardSession: "desk",
		repos: [repo],
		items,
		rules: propose(data.state.rules, [repo], login, now, { op: "include", repo: "maintainer/project" }).next,
	});
	const launches: string[] = [],
		writes: string[] = [];
	const github = {
		verify: async () => {},
		repos: async () => [repo],
		items: async () => items,
		current: async (_r: Repo, i: Item) => i,
		detail: async (_r: Repo, item: Item): Promise<Detail> => ({
			item,
			status: "OPEN",
			body: "",
			checks: [],
			comments: [],
			diff: "",
			truncated: false,
		}),
		mutate: async (_r: Repo, i: Item) => {
			writes.push(i.key);
		},
	};
	const svc: Parameters<typeof command>[2] = {
		github: () => github,
		prepare: async () => ({ folder: "/tree", checkout: "/repo" }),
		sessions: {
			unused: async () => [],
			latest: async () => "Checked",
			statuses: async (jobs) => Object.fromEntries(jobs.map((j) => [j.session, j.status])),
			dashboard: async () => "desk",
			launch: async ({ prompt, existing }) => ({
				session: existing?.session ?? String(launches.push(prompt)),
				project: "project",
			}),
		},
	};
	const send = (c: Command) => command(data, c, svc, ctx);
	const approve = () => send({ op: "approve", id: data.state.proposal!.id });
	const agent = (session: string, input: unknown) => fromAgent(data, session, JSON.stringify(input), svc, ctx);
	return { data, github, send, agent, svc, approve, writes, launches };
}

it("reports the same authorship and per-repository totals to the assistant as to Trending", async () => {
	const own = { ...pr(1), dependabot: false, author: login };
	const external = { ...pr(2), kind: "issue" as const, head: "", author: "bob", dependabot: false, external: true };
	const { agent, data } = fixture([own, external, pr(3)]);
	data.state.repos.push({ ...repo, id: "not-tracked", name: "other" });
	const snapshot = (await agent("desk", { op: "inspect" })) as {
		items: { authorship: string }[];
		repos: { openCounts?: unknown }[];
	};
	assert.deepEqual(
		snapshot.items.map((item) => item.authorship),
		["mine", "external", "dependabot"],
	);
	assert.deepEqual(snapshot.repos[0].openCounts, {
		mine: { pr: 1, issue: 0 },
		external: { pr: 0, issue: 1 },
		dependabot: 1,
	});
	assert.equal(snapshot.repos[1].openCounts, undefined);
	const detail = (await agent("desk", { op: "inspect", key: external.key })) as { item: { authorship: string } };
	assert.equal(detail.item.authorship, "external");
});

it("updates just the inspected item, wakes its snooze and preserves activity across the next sync", async () => {
	const prior = { ...pr(1), dependabot: false, author: "alice", external: true };
	const other = pr(2);
	const { agent, data, github } = fixture([prior, other]);
	const updated = { ...prior, head: "new", updatedAt: new Date().toISOString(), comments: 2, lastActor: "bob" };
	data.state.lastSync = now;
	data.state.snoozes[prior.key] = new Date(Date.now() + 3600000).toISOString();
	const load = github.detail;
	github.detail = async (r) => ({ ...(await load(r, updated)), body: "New discussion" });
	const read = (await agent("desk", { op: "inspect", key: prior.key })) as { item: Item; detail: Detail };
	assert.equal(read.item.head, "new");
	assert.equal(read.detail.body, "New discussion");
	assert.equal(read.detail.status, "OPEN");
	assert.deepEqual(data.state.items, [updated, other]);
	assert.equal(data.state.lastSync, now);
	assert.deepEqual(data.state.stars, {});
	assert.deepEqual(data.state.snoozes, {});
	assert.equal(data.state.alerts.length, 1);
	assert.match(data.state.alerts[0].text, /bob replied/);
	github.items = async () => [updated, other];
	await refresh(data, github);
	assert.equal(data.state.alerts.length, 1);
});

it("never carries pending approval or queued work onto a refreshed head", async () => {
	const old = pr(1);
	const { data, github, send, approve, writes, launches, svc } = fixture([old]);
	await send({ op: "publish", key: old.key, mutation: { kind: "merge" } });
	data.state.queue = [{ key: old.key, head: old.head, group: "g" }];
	const load = github.detail;
	const updated = { ...old, head: "new" };
	github.detail = async (r) => load(r, updated);
	await detail(data, old.key, svc);
	await assert.rejects(approve(), /changed/);
	assert.deepEqual(writes, []);
	await tick(data, svc, ctx, false);
	assert.match(data.state.alerts[0].text, /head changed/);
	github.current = async () => ({ ...updated, head: "changed again" });
	await send({ op: "work", key: old.key, action: "review" });
	await assert.rejects(approve(), /changed/);
	assert.deepEqual(launches, []);
});

it("keeps a completed selection readable but outside open items, queues and actions", async () => {
	const old = pr(1);
	const { data, github, svc, send } = fixture([old]);
	data.state.view.selected = [old.key];
	data.state.queue = [{ key: old.key, head: old.head, group: "g" }];
	const load = github.detail;
	github.detail = async (r) => ({ ...(await load(r, old)), status: "MERGED" });
	const result = await detail(data, old.key, svc);
	assert.equal(result.status, "MERGED");
	assert.deepEqual(data.state.completed, { item: old, status: "MERGED" });
	assert.deepEqual(data.state.items, []);
	assert.deepEqual(data.state.queue, []);
	assert.match(data.state.alerts[0].text, /Review not started.*no longer open/);
	await assert.rejects(send({ op: "work", key: old.key, action: "review" }), /no longer tracked/);
	await assert.rejects(send({ op: "publish", key: old.key, mutation: { kind: "merge" } }), /no longer tracked/);
	await assert.rejects(send({ op: "batch", keys: [old.key] }), /no longer tracked/);
	github.items = async () => [];
	await refresh(data, github);
	assert.equal(data.state.completed?.status, "MERGED");
	assert.deepEqual(data.state.view.selected, [old.key]);
	await send({ op: "navigate", view: { ...data.state.view, selected: [] } });
	assert.equal(data.state.completed, undefined);
});

it("preserves a selection closed before sync, but drops it if the repo leaves scope", async () => {
	const old = pr(1);
	const { data, github } = fixture([old]);
	data.state.view.selected = [old.key];
	const load = github.detail;
	github.items = async () => [];
	github.detail = async (r) => ({ ...(await load(r, old)), status: "CLOSED" });
	await refresh(data, github);
	assert.equal(data.state.completed?.status, "CLOSED");
	github.repos = async () => [];
	await refresh(data, github);
	assert.equal(data.state.completed, undefined);
	assert.deepEqual(data.state.view.selected, []);
});

it("does not partially refresh state when a detail request fails", async () => {
	const { data, svc, github } = fixture([pr(1)]);
	const before = structuredClone(data);
	github.detail = async () => {
		throw new Error("offline");
	};
	await assert.rejects(detail(data, "R#1", svc), /offline/);
	assert.deepEqual(data, before);
});

it("revalidates reviewed heads, prevents replay and keeps publishing human-only", async () => {
	const item = pr(1);
	const { data, send, agent, approve, writes } = fixture([item]);
	const publish = { op: "publish" as const, key: item.key, mutation: { kind: "merge" as const } };
	await send(publish);
	assert.deepEqual(writes, []);
	await assert.rejects(agent("other", { op: "inspect" }), /not connected/);
	await assert.rejects(
		agent("desk", { op: "act", command: JSON.stringify({ op: "approve", id: data.state.proposal!.id }) }),
		/maintainer/,
	);
	item.head = "b".repeat(40);
	await assert.rejects(approve(), /changed/);
	assert.equal(writes.length, 0);
	await send(publish);
	const id = data.state.proposal!.id;
	await approve();
	await assert.rejects(send({ op: "approve", id }), /resolved/);
	assert.deepEqual(writes, ["R#1"]);
});
it("requires approval before work from outsiders, and checks current head again before launch", async () => {
	const item = { ...pr(1), external: true, dependabot: false };
	const { data, send, approve, launches, github } = fixture([item]);
	const work = { op: "work" as const, key: item.key, action: "review" as const };
	await send(work);
	assert.equal(launches.length, 0);
	github.current = async () => ({ ...item, head: "new" });
	await assert.rejects(approve(), /changed/);
	assert.equal(data.state.jobs.length, 0);
	github.current = async () => item;
	await send(work);
	await approve();
	assert.equal(data.state.jobs.length, 1);
	await send(work);
	await approve();
	assert.equal(data.state.jobs.length, 1);
});
it("keeps a linked issue draft on its intended discussion and requires a separate public approval", async () => {
	const pull = { ...pr(2), dependabot: false, linked: [1] };
	const issue = { ...pr(1), kind: "issue" as const, head: "", dependabot: false };
	const { data, svc, send, writes, agent, approve } = fixture([issue, pull]);
	await send({ op: "work", key: pull.key, action: "review" });
	data.state.jobs[0].status = "idle";
	await send({ op: "work", key: issue.key, action: "draft" });
	assert.equal(data.state.jobs.length, 1);
	const read = { op: "readDraft" as const, key: issue.key };
	await assert.rejects(send(read), /No completed draft/);
	data.state.jobs[0].status = "idle";
	await assert.rejects(send(read), /No public reply/);
	const body = "Thanks for reporting.\n\nReproduced on main.";
	svc.sessions.latest = async () => `Public reply:\n${body}`;
	await assert.rejects(send({ ...read, key: pull.key }), /No completed draft/);
	assert.deepEqual(await send(read), { body });
	assert.deepEqual(await agent("desk", { op: "act", command: JSON.stringify(read) }), { body });
	assert.equal(data.state.proposal, undefined);
	await send({ op: "publish", key: issue.key, mutation: { kind: "reply", body } });
	assert.deepEqual(writes, []);
	await approve();
	assert.deepEqual(writes, [issue.key]);
	issue.updatedAt = "2026-03-19T15:10:00Z";
	await assert.rejects(send(read), /No completed draft/);
});

it("shares approved capacity across manual and queued sessions, including work awaiting input", async () => {
	const own = { ...pr(1), author: login, dependabot: false };
	const other = { ...own, number: 2, key: "R#2" };
	const { data, send, agent, approve, svc, launches } = fixture([own, other, pr(3), pr(4)]);
	const inspect = async () => ((await agent("desk", { op: "inspect" })) as { sessionLimit: number }).sessionLimit;
	await agent("desk", { op: "act", command: JSON.stringify({ op: "sessionLimit", limit: 1 }) });
	assert.match(data.state.proposal!.summary, /3 → 1/);
	assert.equal(await inspect(), 3);
	await approve();
	assert.equal(await inspect(), 1);
	const work = { op: "work" as const, key: own.key, action: "review" as const };
	await send(work);
	data.state.jobs[0].status = "needs-you";
	await assert.rejects(send({ ...work, key: other.key }), /limit reached/);
	await assert.rejects(send({ ...work, key: "R#3" }), /limit reached/);
	await assert.rejects(send({ ...work, fresh: true }), /limit reached/);
	assert.equal(data.state.proposal, undefined);
	await send({ op: "batch", keys: ["R#3", "R#4"] });
	assert.match(data.state.proposal!.summary, /session limit: 1/);
	await approve();
	assert.equal(data.state.queue.length, 2);
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 1);
	await send(work);
	assert.equal(data.state.jobs[0].status, "working");
	assert.equal(data.state.jobs.length, 1);
	data.state.jobs[0].status = "idle";
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 2);
	assert.deepEqual(
		data.state.queue.map((q) => q.key),
		["R#4"],
	);
	await assert.rejects(send(work), /limit reached/);
});

it("changes the queue limit without stopping work or requiring another batch approval", async () => {
	const items = [pr(1), pr(2), pr(3), pr(4), pr(5)];
	const { data, send, approve, svc, launches } = fixture(items);
	await send({ op: "batch", keys: items.map((i) => i.key) });
	await approve();
	assert.equal(launches.length, 3);
	await send({ op: "sessionLimit", limit: 1 });
	await approve();
	await tick(data, svc, ctx, false);
	assert.deepEqual(
		data.state.jobs.map((j) => j.status),
		["working", "working", "working"],
	);
	assert.equal(data.state.queue.length, 2);
	await send({ op: "sessionLimit", limit: 4 });
	await approve();
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 4);
	assert.equal(data.state.queue.length, 1);
});

it("shares research within approved batches, uses independent sessions and enforces the cap", async () => {
	const items = [pr(1), pr(2, 1), pr(3), pr(4), pr(5)];
	const { data, send, approve, svc, launches, agent } = fixture(items);
	await send({ op: "batch", keys: items.map((i) => i.key) });
	assert.equal(launches.length, 0);
	await approve();
	assert.equal(launches.length, 3);
	assert.deepEqual(
		data.state.queue.map((e) => e.key),
		["R#2", "R#5"],
	);
	await assert.rejects(agent("1", { op: "inspect" }), /dependency/);
	await agent("1", { op: "share", analysis: "Release note A" });
	data.state.jobs[0].status = "idle";
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 4);
	assert.match(launches[3], /Release note A/);
	assert.equal(new Set(data.state.jobs.map((j) => j.session)).size, 4);
	items[4].head = "changed";
	data.state.jobs[0].status = "idle";
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 4);
	assert.match(data.state.alerts[0].text, /head changed/);
});
it("keeps local worktree cleanup off the assistant command surface", async () => {
	const { agent } = fixture([]);
	await assert.rejects(agent("desk", { op: "act", command: JSON.stringify({ op: "reviewWorktrees" }) }), /maintainer/);
});

it("rolls back failed batch launches but keeps a created session when delivery fails", async () => {
	const items = [pr(1), pr(2), pr(3)];
	const { data, send, approve, svc } = fixture(items);
	const rolledBack: string[] = [];
	svc.prepare = async (_, item) => ({
		checkout: "/repo",
		folder: item.key,
		rollback: async () => {
			rolledBack.push(item.key);
		},
	});
	svc.sessions.launch = async ({ folder, onCreated }) => {
		if (folder === "R#2") onCreated!({ project: "p", session: "s" });
		throw new Error("Launch failed");
	};
	await send({ op: "batch", keys: items.map((i) => i.key) });
	await approve();
	assert.deepEqual(rolledBack, ["R#1", "R#3"]);
	assert.deepEqual(
		data.state.jobs.map((j) => [j.session, j.folder, j.status]),
		[["s", "R#2", "failed"]],
	);
	assert.equal(data.state.alerts.filter((a) => a.text.includes("Launch failed")).length, 3);
});

it("drops non-public inventory without silently losing the last complete sync on failure", async () => {
	const { data, github } = fixture([pr(1)]);
	github.repos = async () => {
		throw new Error("offline");
	};
	await assert.rejects(refresh(data, github), /offline/);
	assert.equal(data.state.items.length, 1);
	github.repos = async () => [];
	await refresh(data, github);
	assert.equal(data.state.items.length, 0);
});
it("never substitutes a different login for a pinned account", async () => {
	const { data, send } = fixture([]);
	await assert.rejects(send({ op: "connect", login: "another" }), /pinned/);
	data.state.suspended = true;
	await assert.rejects(send({ op: "refresh" }), /Reconnect/);
	await send({ op: "connect" });
	assert.equal(data.state.suspended, false);
});

it("can use a marked public note from an early review without forwarding its entire answer", async () => {
	const items = [pr(1), pr(2, 1)];
	const { data, send, approve, svc, launches } = fixture(items);
	await send({ op: "batch", keys: items.map((i) => i.key) });
	await approve();
	assert.equal(launches.length, 1);
	svc.sessions.statuses = async () => ({ "1": "idle" });
	svc.sessions.latest = async () => "Private observations\nShared dependency notes: New API\nLocal project details";
	await tick(data, svc, ctx, false);
	assert.equal(launches.length, 2);
	assert.match(launches[1], /New API/);
	assert.doesNotMatch(launches[1], /Private observations|Local project/);
});
