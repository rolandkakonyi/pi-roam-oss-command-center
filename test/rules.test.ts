import assert from "node:assert/strict";
import { test } from "node:test";
import type { Repo } from "../model.ts";
import { evaluate, inclusion, initialRules, propose, type Rule, type RulesState } from "../rules.ts";

const now = "2026-03-10T12:00:00Z";
const repo: Repo = {
	id: "R1",
	owner: "Alice",
	name: "pi-tool",
	stars: 1,
	forks: 23,
	topics: ["Roam"],
	language: "TypeScript",
	permission: "MAINTAIN",
	fork: false,
	archived: false,
	template: false,
	updatedAt: "2026-03-09T12:00:00Z",
};
const other = { ...repo, id: "R2", owner: "other" };
const rule: Rule = { name: "One star", retention: "while", when: { field: "stars", op: "gte", value: 1 } };
const slug = "alice/pi-tool";
const faded = { ...repo, stars: 0 };
function start(r: Rule = rule) {
	return propose(initialRules(), [repo], "alice", now, { op: "add", rule: r }).next;
}
function change(state: RulesState, c: unknown) {
	return propose(state, [faded], "alice", now, c).next;
}

test("setup is opt-in and preview includes changes, matching names and explanations without changing live scope", () => {
	const empty = evaluate(initialRules(), [repo, other], "alice", now);
	const snapshot = structuredClone(empty);
	const { next, summary } = propose(empty, [repo, other], "alice", now, {
		op: "add",
		rule: {
			...rule,
			when: {
				all: [
					{ field: "owner", op: "eq", value: "$me" },
					{ not: { field: "fork", op: "eq", value: true } },
					{
						any: [
							{ field: "name", op: "glob", value: "Pi-*-tool" },
							{ field: "topic", op: "eq", value: "roam" },
						],
					},
				],
			},
		},
	});
	assert.deepEqual(empty, snapshot);
	assert.equal(inclusion(empty, repo).included, false);
	assert.match(summary, /1 added/);
	assert.match(summary, /Alice\/pi-tool/);
	assert.match(inclusion(next, repo).reasons.join(), /Matches One star/);
	assert.equal(inclusion(next, other).included, false);
	assert.match(inclusion(next, other).reasons.join(), /Does not match One star/);
});

test("fields support name criteria, dates, numeric and permission thresholds, labels and flags", () => {
	const all: Rule = {
		...rule,
		when: {
			all: [
				{ field: "repo", op: "eq", value: "ALICE/pi-tool" },
				{ field: "name", op: "prefix", value: "pi-" },
				{ field: "name", op: "suffix", value: "TOOL" },
				{ field: "name", op: "glob", value: "p*-t*l" },
				{ field: "permission", op: "gte", value: "WRITE" },
				{ field: "language", op: "eq", value: "typescript" },
				{ field: "updatedAt", op: "lte", value: "2026-03-09" },
				{ field: "ageDays", op: "lte", value: 1 },
				{ field: "forks", op: "gte", value: 23 },
				{ field: "archived", op: "eq", value: false },
				{ field: "template", op: "eq", value: false },
			],
		},
	};
	const state = start(all);
	assert.equal(inclusion(state, repo).included, true);
	for (const edit of [
		{ permission: "TRIAGE" as const },
		{ updatedAt: "2026-03-10T00:00:00Z" },
		{ updatedAt: "2026-03-01T00:00:00Z" },
		{ forks: 22 },
		{ archived: true },
		{ template: true },
	]) {
		const candidate = evaluate(state, [{ ...repo, ...edit }], "alice", now);
		assert.ok(inclusion(candidate, repo).pending);
	}
});

test("first match retention follows IDs, survives undo, and never monitors a missing public repo", () => {
	const state = start({ ...rule, retention: "once" });
	const renamed = { ...faded, name: "renamed" };
	assert.match(inclusion(evaluate(state, [renamed], "alice", now), renamed).reasons[0], /Retained/);
	assert.equal(inclusion(evaluate(state, [], "alice", now), repo).included, false);
	const modified = change(state, {
		op: "edit",
		name: rule.name,
		rule: { ...rule, retention: "once", when: { field: "stars", op: "gte", value: 10 } },
	});
	assert.equal(inclusion(modified, repo).pending, true);
	const restored = change(modified, { op: "undo" });
	assert.match(inclusion(restored, repo).reasons[0], /Retained/);
	const excluded = change(restored, { op: "exclude", repo: slug });
	assert.equal(inclusion(excluded, repo).included, false);
	assert.equal(inclusion(evaluate(excluded, [repo], "alice", now), repo).included, false);
});

test("lost eligibility by rule stays monitored pending a per-repository decision, including after rule edits", () => {
	const pending = evaluate(start(), [faded], "alice", now);
	assert.ok(inclusion(pending, repo).included && inclusion(pending, repo).pending);
	const resolve = (action: string) => change(pending, { op: "resolve", repo: slug, action });
	const keep = resolve("keep");
	assert.deepEqual(keep.config.include, [slug]);
	assert.ok(!inclusion(keep, repo).pending && inclusion(keep, repo).included);
	const stopped = resolve("stop");
	assert.equal(inclusion(stopped, repo).included, false);
	assert.equal(inclusion(change(stopped, { op: "undo" }), repo).pending, true);
	const finishing = resolve("finish");
	assert.ok(inclusion(evaluate(finishing, [faded], "alice", now, new Set(["R1"])), repo).included);
	assert.equal(inclusion(evaluate(finishing, [faded], "alice", now, new Set()), repo).included, false);
	const immediate = change(finishing, { op: "exclude", repo: slug });
	assert.equal(inclusion(immediate, repo).included, false);
	assert.ok(change(immediate, { op: "undo" }).matches[repo.id].defer);
	const revised = change(pending, {
		op: "edit",
		name: rule.name,
		rule: { ...rule, when: { field: "stars", op: "gte", value: 0 } },
	});
	assert.equal(inclusion(revised, repo).pending, false);
	const removed = change(revised, { op: "remove", name: rule.name });
	assert.equal(inclusion(removed, repo).pending, true);
	assert.throws(() => change(keep, { op: "resolve", action: "stop", repo: slug }), /no longer pending/);
});

test("portable config carries overrides without retention history, merges exclusions first and validates all properties", () => {
	const configured = change(start({ ...rule, retention: "once" }), {
		op: "attention",
		repo: "Alice/pi-tool",
		value: "mine",
	});
	const config = JSON.parse(JSON.stringify(configured.config));
	assert.deepEqual(Object.keys(config).sort(), ["attention", "exclude", "include", "rules", "version"]);
	const imported = change(initialRules(), { op: "import", config });
	assert.equal(inclusion(imported, repo).attention, "mine");
	assert.equal(inclusion(imported, repo).included, false);
	const conflicting = change(initialRules(), {
		op: "import",
		config: { ...config, include: [slug], exclude: [slug] },
	});
	assert.deepEqual(conflicting.config.include, []);
	assert.equal(inclusion(conflicting, repo).included, false);
	for (const bad of [
		{ version: 2 },
		{ credentials: "unsupported" },
		{ include: ["/local/path"] },
		{ rules: [rule, rule] },
		{ rules: [{ ...rule, when: { any: [] } }] },
		{ rules: [{ ...rule, when: { field: "permission", op: "gte", value: "ROOT" } }] },
		{ rules: [{ ...rule, when: { field: "updatedAt", op: "gte", value: "2025-02-29" } }] },
	]) {
		assert.throws(() => change(initialRules(), { op: "import", config: { ...config, ...bad } }));
	}
	assert.throws(() => change(initialRules(), { op: "unknown" }));
});
