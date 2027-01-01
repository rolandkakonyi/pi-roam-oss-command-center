import { isAbsolute } from "node:path";
import {
	arr,
	bool,
	checkValue,
	int,
	lit,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { type Command, maxSessionLimit } from "./state.ts";

const sections = ["inbox", "repositories", "work", "dependabot", "trending", "notifications", "settings"] as const;
const actions = ["investigate", "plan", "implement", "review", "draft", "fix"] as const;
const login = str({ max: 39, pattern: "^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$" });
const id = str({ max: 512, pattern: "^[^\\s\\x00]+$" });
const repoId = "[a-zA-Z0-9_+=-]+";
const key = str({ max: 512, pattern: `^${repoId}#[1-9][0-9]*$` });
const keys = { ...arr(key, { min: 1 }), uniqueItems: true };
const view = obj({
	section: oneOf(...sections),
	authorship: opt(oneOf("all", "mine", "external")),
	filter: str(),
	repoId: str({ max: 512, pattern: `^(?:${repoId})?$` }),
	selected: { ...arr(key), uniqueItems: true },
});
const mutation = union([
	obj({ kind: lit("reply"), body: str({ max: 65536, pattern: "\\S" }) }),
	obj({ kind: lit("close") }),
	obj({ kind: lit("merge") }),
]);
const command = union([
	obj({ op: lit("refresh") }),
	obj({ op: lit("reviewWorktrees") }),
	obj({ op: lit("connect"), login: opt(login) }),
	obj({ op: lit("session") }),
	obj({ op: lit("sessionLimit"), limit: int({ min: 1, max: maxSessionLimit }) }),
	obj({ op: lit("navigate"), view }),
	obj({ op: lit("rules"), change: unknown() }),
	obj({ op: lit("snooze"), keys, until: str() }),
	obj({ op: lit("read"), ids: { ...arr(id, { min: 1 }), uniqueItems: true } }),
	obj({ op: lit("work"), key, action: oneOf(...actions), fresh: opt(bool()), checkout: opt(str()) }),
	obj({ op: lit("readDraft"), key }),
	obj({ op: lit("batch"), keys }),
	obj({ op: lit("publish"), key, mutation }),
	obj({ op: lit("approve"), id }),
	obj({ op: lit("cancel"), id }),
]);

function checkDeadline(until: string) {
	if (until === "") return;
	const timestamp = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
	// Date.parse normalizes impossible calendar dates such as February 30.
	const day = new Date(until.slice(0, 10));
	if (!timestamp.test(until) || day.getUTCDate() !== Number(until.slice(8, 10)) || !(Date.parse(until) > Date.now())) {
		throw new Error('Use a future ISO timestamp with a time zone to snooze, or "" to wake.');
	}
}

export function parseCommand(json: string): Command {
	if (typeof json !== "string") throw new Error("Send the dashboard command as a JSON string.");
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		throw new Error("Expected a dashboard command in JSON format.");
	}
	const error = checkValue(command, raw);
	if (error !== undefined) throw new Error(`Invalid dashboard command: ${error}`);
	const value = raw as Static<typeof command>;
	if (value.op === "snooze") checkDeadline(value.until);
	if (
		value.op === "work" &&
		value.checkout !== undefined &&
		(!isAbsolute(value.checkout) || /[\0\r\n]/.test(value.checkout))
	) {
		throw new Error("Specify an absolute checkout path.");
	}
	return value;
}

export const commandGuide = `Send one JSON command at a time. Use exact item keys (repository ID#number), repository IDs and notification IDs from inspect. Do not invent IDs or repeat entries in lists.
{"op":"refresh"} syncs GitHub.
{"op":"navigate","view":{"section":"inbox","filter":"","repoId":"","selected":[]}} replaces the entire view. Sections: ${sections.join(", ")}. Use empty strings to clear filters and an array of item keys for selected. In the inbox, set view.authorship to "mine", "external" or "all" (default).
{"op":"rules","change":{"op":"include","repo":"owner/name"}} proposes a rule change. See rule guide for other change forms.
{"op":"snooze","keys":["R_abc#1"],"until":""} wakes items. To snooze, set until to a future ISO timestamp including seconds and time zone.
{"op":"read","ids":["notification-id"]} marks notifications read.
{"op":"work","key":"R_abc#1","action":"review"} starts or resumes work. Actions: ${actions.join(", ")}. Optional fresh: true for a new session, checkout: absolute path for a specific local checkout.
{"op":"readDraft","key":"R_abc#1"} reads the completed public reply draft for that item. Check it before proposing publication.
{"op":"sessionLimit","limit":2} proposes changing the maximum parallel work sessions (1–${maxSessionLimit}, including sessions awaiting input). Inspect sessionLimit for the current value.
{"op":"batch","keys":["R_abc#1","R_def#2"]} proposes a Dependabot review batch.
{"op":"publish","key":"R_abc#1","mutation":{"kind":"reply","body":"Proposed public reply"}} proposes an action for human review. Other mutations: {"kind":"close"} for an issue, {"kind":"merge"} for a pull request.`;
