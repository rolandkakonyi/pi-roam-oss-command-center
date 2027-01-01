import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item, Job, Repo } from "../model.ts";
import { evaluate, initialRules } from "../rules.ts";
import type { State } from "../state.ts";
import { classify, growth, jobAlerts, jobFor, reconcile } from "../triage.ts";

const before = "2025-01-10T12:00:00Z";
const now = "2025-01-10T12:15:00Z";
const later = "2025-01-10T12:30:00Z";
const repo: Repo = {
	id: "R",
	owner: "Alice",
	name: "example",
	stars: 0,
	forks: 0,
	topics: [],
	language: "",
	permission: "WRITE",
	archived: false,
	fork: false,
	template: false,
	updatedAt: before,
};
const issue: Item = {
	key: "R#1",
	repoId: "R",
	number: 1,
	kind: "issue",
	title: "Bad output",
	author: "bob",
	url: "",
	createdAt: before,
	updatedAt: before,
	labels: [],
	involved: false,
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
const pr: Item = {
	...issue,
	key: "R#2",
	number: 2,
	kind: "pr",
	head: "abc",
	mergeState: "CLEAN",
	checks: "SUCCESS",
	review: "APPROVED",
};
const job: Job = {
	key: issue.key,
	task: issue,
	session: "session",
	project: "project",
	folder: "/repo",
	action: "investigate",
	head: "",
	status: "working",
	updatedAt: before,
};

function dashboard(items: Item[] = [issue], project = repo, attention?: "all" | "mine"): State {
	const rules = initialRules();
	rules.config.rules.push({ name: "Tracked", when: { field: "stars", op: "gte", value: 0 }, retention: "while" });
	if (attention) rules.config.attention[`${project.owner}/${project.name}`.toLowerCase()] = attention;
	return {
		login: "alice",
		dashboardSession: "",
		repos: [project],
		rules: evaluate(rules, [project], "alice", before),
		items,
		jobs: [],
		queue: [],
		snoozes: {},
		alerts: [],
		stars: {},
		lastSync: before,
		error: "",
		suspended: false,
		view: { section: "inbox", filter: "", repoId: "", selected: [] },
	};
}
function refresh(state: State, at: string, items = state.items, repos = state.repos) {
	const rules = evaluate(state.rules, repos, state.login, at);
	return reconcile(state, { ...state, repos, items, rules, lastSync: at }, at);
}

test("attention defaults to owned repos and involvement, with overrides and eligibility taking priority", () => {
	const org = { ...repo, owner: "Team" };
	const shared = dashboard([issue], org);
	assert.equal(classify(dashboard(), issue, now).lane, "attention");
	assert.equal(classify(shared, issue, now).lane, "other");
	assert.equal(classify(shared, { ...issue, involved: true }, now).lane, "attention");
	assert.equal(classify(dashboard([issue], org, "all"), issue, now).lane, "attention");
	assert.equal(classify(dashboard([issue], repo, "mine"), issue, now).lane, "other");
	assert.equal(classify({ ...dashboard(), rules: initialRules() }, issue, now).lane, "other");
	assert.equal(classify({ ...dashboard(), repos: [] }, issue, now).lane, "other");
	assert.equal(classify(dashboard([issue], { ...repo, archived: true }), issue, now).lane, "other");
});

test("waiting, backlog and active work are separate from new human attention", () => {
	const state = dashboard();
	const stale = { ...issue, updatedAt: "2024-12-01T10:00:00Z" };
	assert.equal(classify(state, stale, now).lane, "backlog");
	assert.equal(classify(state, { ...issue, comments: 1, lastActor: "ALICE" }, now).lane, "waiting");
	const working = { ...state, jobs: [job] };
	assert.equal(classify(working, stale, now).lane, "working");
	assert.equal(classify(working, { ...issue, comments: 1, updatedAt: now }, now).lane, "attention");
	assert.equal(classify({ ...state, jobs: [{ ...job, status: "needs-you" }] }, stale, now).lane, "attention");
});

test("only reuse a linked session for an unambiguous issue and PR, preferring the newest direct session", () => {
	const linked = { ...pr, linked: [issue.number] };
	const review = { ...job, key: pr.key, head: pr.head, session: "review" };
	const state = { ...dashboard([issue, linked]), jobs: [review] };
	assert.equal(jobFor(state, issue), review);
	assert.equal(jobFor({ ...state, jobs: [job] }, linked), job);
	const fresh = { ...job, session: "fresh" };
	assert.equal(jobFor({ ...state, jobs: [review, fresh, job] }, issue), fresh);
	const other = { ...linked, key: "R#3", number: 3 };
	assert.equal(jobFor({ ...state, items: [issue, linked, other] }, issue), undefined);
	assert.equal(jobFor({ ...state, items: [issue, { ...linked, linked: [1, 4] }] }, issue), undefined);
	assert.equal(jobFor({ ...state, items: [issue, { ...linked, repoId: "S" }] }, issue), undefined);
});

test("merge readiness requires a clean PR, write permission and no outstanding checks or reviews", () => {
	const state = dashboard([pr]);
	assert.equal(classify(state, pr, now).lane, "ready");
	assert.equal(classify(dashboard([pr], { ...repo, permission: "TRIAGE" }), pr, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, mergeState: "UNKNOWN" }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, head: "" }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, checks: "UNKNOWN" }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, review: "UNKNOWN" }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, draft: true }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, checks: "PENDING" }, now).lane, "waiting");
	assert.equal(classify(state, { ...pr, review: "REVIEW_REQUIRED" }, now).lane, "attention");
	assert.equal(classify(state, { ...pr, review: "CHANGES_REQUESTED" }, now).lane, "waiting");
	assert.match(
		classify(state, { ...pr, mergeState: "BLOCKED", review: "", checks: "" }, now).reason,
		/no specific blocker/,
	);
	assert.match(classify(state, { ...pr, mergeState: "BLOCKED", checks: "ERROR" }, now).reason, /failed/);
	assert.match(classify(state, { ...pr, mergeState: "DIRTY" }, now).reason, /conflicts/);
});

test("onboarding is silent; notification history survives reads and unchanged refreshes", () => {
	const state = { ...dashboard(), lastSync: "" };
	const pending = { ...pr, checks: "PENDING" };
	const initial = refresh(state, before, [pending], [{ ...repo, stars: 4 }]);
	assert.deepEqual(initial.alerts, []);
	const ready = refresh(initial, now, [pr]);
	assert.equal(ready.alerts.length, 1);
	assert.match(ready.alerts[0].text, /Alice\/example#2: Ready to merge/);
	ready.alerts[0].read = true;
	assert.deepEqual(refresh(ready, later).alerts, ready.alerts);
	assert.equal(initial.alerts.length, 0);
	const incoming = refresh(ready, later, [pr, { ...issue, createdAt: later, updatedAt: later }]);
	assert.equal(incoming.alerts.length, 2);
	assert.equal(incoming.alerts[0].key, issue.key);
	assert.equal(incoming.alerts[1].read, true);
});

test("only external replies and newly failed checks wake a snooze early", () => {
	const state = { ...dashboard([pr]), snoozes: { [pr.key]: later } };
	const self = refresh(state, now, [{ ...pr, comments: 1, lastActor: "ALICE" }]);
	assert.equal(classify(self, pr, now).lane, "snoozed");
	assert.deepEqual(self.alerts, []);
	const reply = refresh(state, now, [{ ...pr, comments: 1 }]);
	assert.deepEqual(reply.snoozes, {});
	assert.match(reply.alerts[0].text, /bob replied/);
	const failure = refresh(state, now, [{ ...pr, checks: "FAILURE" }]);
	assert.deepEqual(failure.snoozes, {});
	assert.match(failure.alerts[0].text, /Checks failed/);
	assert.deepEqual(refresh(failure, later).alerts, failure.alerts);
	assert.deepEqual(refresh(failure, later, [{ ...failure.items[0], mergeState: "BLOCKED" }]).alerts, failure.alerts);
	assert.deepEqual(refresh(self, later).snoozes, {});
	assert.deepEqual(refresh(self, later).alerts, []);
	assert.deepEqual(refresh(state, now, []).snoozes, {});
	assert.equal(state.snoozes[pr.key], later);
});

test("Dependabot updates stay in the dedicated queue until intervention is needed", () => {
	const bot = { ...pr, author: "dependabot", dependabot: true };
	const state = dashboard([{ ...bot, checks: "PENDING" }]);
	const clean = refresh(state, now, [bot]);
	assert.equal(classify(clean, bot, now).lane, "other");
	assert.deepEqual(clean.alerts, []);
	const failed = refresh(clean, later, [{ ...bot, checks: "FAILURE" }]);
	assert.equal(classify(failed, failed.items[0], later).lane, "attention");
	assert.equal(failed.alerts.length, 1);
});

test("job transitions notify once, whether polled alone or with GitHub", () => {
	const state = { ...dashboard(), jobs: [job] };
	const prompt = jobAlerts(state, { ...state, jobs: [{ ...job, status: "needs-you" }] }, now);
	assert.equal(prompt.alerts.length, 1);
	assert.match(prompt.alerts[0].text, /needs your input/);
	assert.deepEqual(refresh(prompt, later).alerts, prompt.alerts);
	const error = reconcile(prompt, { ...prompt, jobs: [{ ...job, status: "failed" }] }, later);
	assert.equal(error.alerts.length, 2);
	assert.match(error.alerts[0].text, /failed/);
});

test("first star survives same-day losses and resampling, growth needs a real weekly baseline", () => {
	const starred = refresh(dashboard(), now, [], [{ ...repo, stars: 1 }]);
	assert.match(starred.alerts[0].text, /first star/);
	assert.equal(growth(starred, starred.repos[0]), null);
	const lost = refresh(starred, later, [], [repo]);
	assert.equal(lost.stars.R.length, 1);
	const week = refresh({ ...lost, alerts: [] }, "2025-01-17T00:00:00Z", [], [{ ...repo, stars: 5 }]);
	assert.equal(growth(week, week.repos[0]), 5);
	assert.deepEqual(week.alerts, []);
	const gap = refresh(week, "2025-01-18T12:00:00Z");
	assert.equal(growth(gap, gap.repos[0]), null);
	const decline = refresh(gap, "2025-01-24T00:00:00Z", [], [repo]);
	assert.equal(growth(decline, repo), -5);
	assert.deepEqual(refresh(decline, "2025-02-20T00:00:00Z", [], [{ ...repo, stars: 1 }]).alerts, []);
});

test("a first star can bring a repo into scope without replaying the existing backlog", () => {
	const state = dashboard([]);
	state.rules = initialRules();
	state.rules.config.rules.push({ name: "Starred", retention: "once", when: { field: "stars", op: "gte", value: 1 } });
	const excluded = refresh(state, now);
	const included = refresh(excluded, later, [issue, pr], [{ ...repo, stars: 1 }]);
	assert.equal(included.alerts.length, 1);
	assert.match(included.alerts[0].text, /first star/);
	assert.equal(classify(included, issue, later).lane, "attention");
});

test("pending removal notifies only on transition and does not silence monitoring", () => {
	const state = dashboard([issue], { ...repo, stars: 1 });
	state.rules.config.rules[0].when = { field: "stars", op: "gte", value: 1 };
	const pending = refresh(state, now, [issue], [repo]);
	assert.match(pending.alerts[0].text, /no longer matches/);
	assert.equal(classify(pending, issue, now).lane, "attention");
	assert.deepEqual(refresh(pending, later).alerts, pending.alerts);
});
