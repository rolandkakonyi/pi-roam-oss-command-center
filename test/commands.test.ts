import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { commandGuide, parseCommand } from "../commands.ts";
import type { Command, View } from "../state.ts";

const key = "R_kgDOabc-1#17";
const view: View = { section: "inbox", filter: "review", repoId: "R_kgDOabc-1", selected: [key] };
function rejected(...examples: unknown[]) {
	for (const value of examples) {
		const json = JSON.stringify(value);
		assert.throws(() => parseCommand(json), Error, json);
	}
}

test("accepted commands preserve the selected items, options and exact public reply", () => {
	const commands: Command[] = [
		{ op: "refresh" },
		{ op: "reviewWorktrees" },
		{ op: "connect" },
		{ op: "connect", login: "A-test2" },
		{ op: "session" },
		{ op: "sessionLimit", limit: 1 },
		{ op: "sessionLimit", limit: 16 },
		{ op: "navigate", view },
		{ op: "navigate", view: { ...view, authorship: "external" } },
		{ op: "navigate", view: { section: "settings", filter: "", repoId: "", selected: [] } },
		{ op: "rules", change: { op: "include", repo: "owner/project" } },
		{ op: "read", ids: [`2026-01-03T13:00:00Z:item:${key}`] },
		{ op: "work", key, action: "investigate" },
		{ op: "readDraft", key },
		{ op: "work", key, action: "plan", checkout: resolve("my checkout"), fresh: true },
		{ op: "batch", keys: [key, "R_xyz#2"] },
		{ op: "publish", key, mutation: { kind: "reply", body: "  Keep whitespace\n\nSecond line." } },
		{ op: "publish", key, mutation: { kind: "close" } },
		{ op: "publish", key, mutation: { kind: "merge" } },
		{ op: "approve", id: "p1" },
		{ op: "cancel", id: "p1" },
	];
	for (const value of commands) assert.deepEqual(parseCommand(JSON.stringify(value)), value);
});

test("rejects malformed or unknown commands and fields, including nested fields", () => {
	assert.throws(() => parseCommand("{"), /JSON/);
	assert.throws(() => parseCommand(JSON.parse('["{}"]')), /JSON string/);
	assert.throws(() => parseCommand('{"op":"refresh","__proto__":{"approve":true}}'));
	rejected(
		null,
		[],
		false,
		{},
		{ op: "delete" },
		{ op: "removeWorktrees", trees: [] },
		{ op: "reviewWorktrees", folder: "/other" },
		{ op: "session", id: "other" },
		...[0, -1, 1.5, 17, "3", null].map((limit) => ({ op: "sessionLimit", limit })),
		{ op: "rules" },
		{ op: "approve", id: "" },
		{ op: "cancel", id: 123 },
		{ op: "read", ids: [null] },
		{ op: "navigate", view: { ...view, section: "elsewhere" } },
		{ op: "navigate", view: { ...view, selected: [42] } },
		{ op: "navigate", view: { ...view, repoId: 7 } },
		{ op: "navigate", view: { ...view, filter: false } },
		{ op: "navigate", view: { ...view, login: "other" } },
		{ op: "navigate", view: { ...view, authorship: "owner" } },
		{ op: "navigate", view: { section: "inbox" } },
	);
});

test("validates account names, work actions and explicit checkout paths before dispatch", () => {
	for (const login of ["", "--help", "a b", "a/../b", "org/user", "me-", "a--b", "a".repeat(40), null])
		rejected({ op: "connect", login });
	const work = { op: "work", key, action: "review" };
	rejected(
		{ ...work, action: "push" },
		{ ...work, fresh: "true" },
		{ ...work, checkout: "../repo" },
		{ ...work, checkout: "~/repo" },
		{ ...work, checkout: `${resolve("repo")}\0bad` },
		{ ...work, session: "unrelated" },
	);
});

test("batch, work and GitHub proposals require item keys, not arbitrary identifiers", () => {
	for (const bad of [false, null, 0, "", "repo", "#1", "repo#0", "repo#-1", "repo#2.5", "repo#1#2", "repo#1\n"]) {
		rejected(
			{ op: "batch", keys: [key, bad] },
			{ op: "work", action: "review", key: bad },
			{ op: "publish", key: bad, mutation: { kind: "merge" } },
		);
	}
	rejected({ op: "batch", keys: [] }, { op: "batch", keys: [key, key] }, { op: "snooze", keys: [], until: "" });
	for (const mutation of [
		{ kind: "reply" },
		{ kind: "reply", body: " \n" },
		{ kind: "merge", body: "x" },
		{ kind: "close", force: true },
		{ kind: "publish" },
	]) {
		rejected({ op: "publish", key, mutation });
	}
});

test("only an empty deadline wakes items; snoozes require real future instants with a zone", () => {
	const snooze = (until: unknown) => ({ op: "snooze", keys: [key], until });
	for (const until of ["", new Date(Date.now() + 3600000).toISOString(), "2096-02-29T23:59:59-05:00"]) {
		assert.deepEqual(parseCommand(JSON.stringify(snooze(until))), snooze(until));
	}
	rejected(
		...[
			false,
			null,
			0,
			"tomorrow",
			"2000-01-01T10:00:00Z",
			"2099-01-01",
			"2099-01-01T10:00:00",
			"2099-02-29T10:00:00Z",
			"2099-01-01T24:00:00Z",
		].map(snooze),
	);
});

test("the guide gives a valid command example for each agent operation and no maintainer-only commands", () => {
	const operations = Array.from(commandGuide.matchAll(/^(\{.+?\}) /gm), ([, json]) => parseCommand(json).op);
	assert.deepEqual(operations.sort(), [
		"batch",
		"navigate",
		"publish",
		"read",
		"readDraft",
		"refresh",
		"rules",
		"sessionLimit",
		"snooze",
		"work",
	]);
});
