import type { Repo } from "./model.ts";

export const permissions = ["READ", "TRIAGE", "WRITE", "MAINTAIN", "ADMIN"] as const;
const numeric = ["eq", "gte", "lte"] as const;
export const operators = {
	owner: ["eq"],
	name: ["eq", "prefix", "suffix", "glob"],
	repo: ["eq"],
	stars: numeric,
	forks: numeric,
	topic: ["eq"],
	language: ["eq"],
	permission: numeric,
	archived: ["eq"],
	fork: ["eq"],
	template: ["eq"],
	updatedAt: ["gte", "lte"],
	ageDays: numeric,
} as const;
export type Field = keyof typeof operators;
export type Condition = { field: Field; op: (typeof operators)[Field][number]; value: string | boolean | number };
export type Expr = Condition | { all: Expr[] } | { any: Expr[] } | { not: Expr };
export type Rule = { name: string; when: Expr; retention: "while" | "once" };
type Attention = "all" | "mine" | "default";
type Config = {
	version: 1;
	rules: Rule[];
	include: string[];
	exclude: string[];
	attention: Record<string, "all" | "mine">;
};
type Match = {
	included: boolean;
	pending: boolean;
	reasons: string[];
	attention: Attention;
	retained: string[];
	defer: boolean;
};
type Revision = {
	at: string;
	summary: string;
	before: Config;
	retained: Record<string, string[]>;
	pending: string[];
	deferred: string[];
};
export type RulesState = { config: Config; matches: Record<string, Match>; history: Revision[] };

export function initialRules(): RulesState {
	return { config: { version: 1, rules: [], include: [], exclude: [], attention: {} }, matches: {}, history: [] };
}

export const ruleGuide = `Propose a change, never apply it. Example change: {"op":"add","rule":{"name":"My starred projects","retention":"once","when":{"all":[{"field":"owner","op":"eq","value":"$me"},{"field":"stars","op":"gte","value":1},{"not":{"field":"fork","op":"eq","value":true}}]}}}.
Rules include if ANY matches. retention: while (continuous) or once (retain by repo ID for this rule). Expressions: {all:[...]}, {any:[...]}, {not:...}, or {field,op,value}. Operators: ${JSON.stringify(operators)}. Case insensitive; owner $me means current login; repo = owner/name; glob uses * for any sequence; permission READ < TRIAGE < WRITE < MAINTAIN < ADMIN; stars, forks, ageDays are nonnegative integers (ageDays since last activity), updatedAt YYYY-MM-DD inclusive, archived/fork/template booleans.
Other changes: {op:'edit',name,rule}, {op:'remove',name}, {op:'include'|'exclude'|'clear',repo:'owner/name'} (replace override, exclude stops now, clear removes override), {op:'attention',repo,value:'all'|'mine'|'default'}, {op:'undo'}, {op:'import',config:{version:1,rules:[],include:[],exclude:[],attention:{}}} to replace configuration, never include runtime data. Pending removals keep monitoring: {op:'resolve',repo,action:'stop'|'finish'|'keep'} (stop now, stop after work, always include); to revise instead, leave pending and propose edited rules.`;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function object(value: unknown, keys?: string[]): Record<string, unknown> {
	check(value && typeof value === "object" && !Array.isArray(value), "Expected a JSON object");
	if (keys)
		check(
			Object.keys(value).every((k) => keys.includes(k)),
			`Allowed properties: ${keys.join(", ")}`,
		);
	return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] {
	check(Array.isArray(value), "Expected an array");
	return value;
}
function text(value: unknown, limit = 128) {
	check(
		typeof value === "string" && value.trim() && value.length <= limit && !/[\r\n\t]/.test(value),
		`Enter a single line of 1–${limit} characters`,
	);
	return value.trim();
}
function slug(value: unknown) {
	const key = text(value, 140).toLowerCase();
	check(/^[\w-]+\/[\w.-]+$/.test(key), "Use the repository name owner/name");
	return key;
}
export function repoName(repo: Repo) {
	return `${repo.owner}/${repo.name}`;
}

function expression(value: unknown, depth = 0): Expr {
	check(depth < 10, "At most ten levels of nested conditions");
	const e = object(value);
	for (const key of ["all", "any", "not"] as const) {
		if (!Object.hasOwn(e, key)) continue;
		object(value, [key]);
		if (key === "not") return { not: expression(e.not, depth + 1) };
		const terms = list(e[key]).map((t) => expression(t, depth + 1));
		check(terms.length, "Add a condition to the group");
		return key === "all" ? { all: terms } : { any: terms };
	}
	object(value, ["field", "op", "value"]);
	check(typeof e.field === "string" && Object.hasOwn(operators, e.field), "Unknown condition field");
	const field = e.field as Field;
	check(
		typeof e.op === "string" && (operators[field] as readonly string[]).includes(e.op),
		`Invalid comparison for ${field}`,
	);
	const op = e.op as Condition["op"];
	if (field === "stars" || field === "forks" || field === "ageDays") {
		check(
			typeof e.value === "number" && Number.isSafeInteger(e.value) && e.value >= 0,
			`${field} must be a nonnegative integer`,
		);
		return { field, op, value: e.value };
	}
	if (field === "archived" || field === "fork" || field === "template") {
		check(typeof e.value === "boolean", `${field} must be true or false`);
		return { field, op, value: e.value };
	}
	const term = field === "repo" ? slug(e.value) : text(e.value);
	if (field === "permission")
		check(
			permissions.some((p) => p === term),
			"Choose a GitHub permission level",
		);
	if (field === "updatedAt")
		check(
			/^\d{4}-\d{2}-\d{2}$/.test(term) &&
				Number.isFinite(Date.parse(term)) &&
				new Date(term).toISOString().startsWith(term),
			"Enter a valid date (YYYY-MM-DD)",
		);
	return { field, op, value: term };
}
function parseRule(value: unknown): Rule {
	const raw = object(value, ["name", "when", "retention"]);
	check(raw.retention === "once" || raw.retention === "while", "Choose once or while for retention");
	return { name: text(raw.name), retention: raw.retention, when: expression(raw.when) };
}
function parseConfig(value: unknown): Config {
	const raw = object(value, ["version", "rules", "include", "exclude", "attention"]);
	check(raw.version === 1, "Expected dashboard configuration version 1");
	const rules = list(raw.rules).map(parseRule);
	check(new Set(rules.map((r) => r.name.toLowerCase())).size === rules.length, "Rule names must be unique");
	const include = [...new Set(list(raw.include).map(slug))];
	const exclude = [...new Set(list(raw.exclude).map(slug))];
	const attention: Config["attention"] = {};
	for (const [name, value] of Object.entries(object(raw.attention))) {
		check(value === "all" || value === "mine", "Attention must be all or mine");
		attention[slug(name)] = value;
	}
	return { version: 1, rules, include: include.filter((name) => !exclude.includes(name)), exclude, attention };
}

function glob(name: string, pattern: string) {
	const parts = pattern.split("*");
	if (parts.length === 1) return name === pattern;
	const start = parts.shift()!,
		end = parts.pop()!;
	if (!name.startsWith(start) || !name.endsWith(end)) return false;
	let pos = start.length;
	for (const part of parts) {
		const index = name.indexOf(part, pos);
		if (index === -1) return false;
		pos = index + part.length;
	}
	return pos <= name.length - end.length;
}
function matches(e: Expr, repo: Repo, login: string, now: string): boolean {
	if ("all" in e) return e.all.every((t) => matches(t, repo, login, now));
	if ("any" in e) return e.any.some((t) => matches(t, repo, login, now));
	if ("not" in e) return !matches(e.not, repo, login, now);
	const { field, op, value } = e;
	const term = String(value).toLowerCase();
	if (field === "topic") return repo.topics.some((t) => t.toLowerCase() === term);
	if (field === "owner" && term === "$me") return repo.owner.toLowerCase() === login.toLowerCase();
	if (field === "updatedAt" || field === "ageDays") {
		if (!Number.isFinite(Date.parse(repo.updatedAt))) return false;
		if (field === "updatedAt") {
			const day = new Date(repo.updatedAt).toISOString().slice(0, 10);
			return op === "gte" ? day >= term : day <= term;
		}
	}
	const actual =
		field === "permission"
			? permissions.indexOf(repo.permission)
			: field === "repo"
				? repoName(repo)
				: field === "ageDays"
					? Math.floor((Date.parse(now) - Date.parse(repo.updatedAt)) / 86400000)
					: repo[field];
	if (typeof actual === "number") {
		const expected = field === "permission" ? permissions.indexOf(value as Repo["permission"]) : Number(value);
		return op === "gte" ? actual >= expected : op === "lte" ? actual <= expected : actual === expected;
	}
	const name = String(actual).toLowerCase();
	if (op === "prefix") return name.startsWith(term);
	if (op === "suffix") return name.endsWith(term);
	if (op === "glob") return glob(name, term);
	return name === term;
}
export function describe(e: Expr): string {
	if ("all" in e) return `(${e.all.map(describe).join(" AND ")})`;
	if ("any" in e) return `(${e.any.map(describe).join(" OR ")})`;
	if ("not" in e) return `NOT ${describe(e.not)}`;
	const label = { eq: "=", gte: "≥", lte: "≤", prefix: "starts with", suffix: "ends with", glob: "matches" };
	return `${e.field} ${label[e.op]} ${JSON.stringify(e.value)}`;
}

// Only the latest complete public inventory is eligible. A missing repository cannot be retained or pending.
export function evaluate(
	state: RulesState,
	repos: Repo[],
	login: string,
	now: string,
	activeRepoIds?: ReadonlySet<string>,
): RulesState {
	const { config } = state;
	const results: RulesState["matches"] = {};
	for (const repo of repos) {
		const key = repoName(repo).toLowerCase();
		const previous = state.matches[repo.id];
		const reasons: string[] = [];
		const retained: string[] = [];
		const excluded = config.exclude.includes(key);
		const defer = !!previous?.defer && excluded && (!activeRepoIds || activeRepoIds.has(repo.id));
		if (excluded) reasons.push(defer ? "Stop after active work finishes" : "Explicitly excluded");
		else {
			if (config.include.includes(key)) reasons.push("Explicitly included");
			for (const rule of config.rules) {
				const hit = matches(rule.when, repo, login, now);
				if (hit || (rule.retention === "once" && previous?.retained.includes(rule.name))) {
					reasons.push(`${hit ? "Matches" : "Retained by"} ${rule.name}: ${describe(rule.when)}`);
					if (rule.retention === "once") retained.push(rule.name);
				}
			}
		}
		const pending = !excluded && !reasons.length && !!previous?.included;
		const included = defer || pending || (!excluded && reasons.length > 0);
		if (pending) reasons.push("Pending removal • still monitored");
		if (!excluded && (pending || !included)) {
			if (!config.rules.length) reasons.push("No rules or explicit inclusion");
			for (const rule of config.rules) reasons.push(`Does not match ${rule.name}: ${describe(rule.when)}`);
		}
		results[repo.id] = { included, pending, attention: config.attention[key] ?? "default", reasons, retained, defer };
	}
	return { ...state, matches: results };
}
export function inclusion(
	state: RulesState,
	repo: Repo,
): Pick<Match, "included" | "pending" | "reasons" | "attention"> {
	return (
		state.matches[repo.id] ?? {
			included: false,
			pending: false,
			reasons: ["Outside the current public inventory"],
			attention: "default",
		}
	);
}

function configChanges(before: Config, after: Config) {
	const lines: string[] = [];
	for (const name of new Set([...before.rules, ...after.rules].map((r) => r.name))) {
		const previous = before.rules.find((r) => r.name === name);
		const current = after.rules.find((r) => r.name === name);
		if (JSON.stringify(previous) === JSON.stringify(current)) continue;
		if (previous) lines.push(`− ${name} (${previous.retention}): ${describe(previous.when)}`);
		if (current) lines.push(`+ ${name} (${current.retention}): ${describe(current.when)}`);
	}
	for (const field of ["include", "exclude"] as const) {
		for (const name of before[field]) if (!after[field].includes(name)) lines.push(`− ${field} ${name}`);
		for (const name of after[field]) if (!before[field].includes(name)) lines.push(`+ ${field} ${name}`);
	}
	for (const name of new Set([...Object.keys(before.attention), ...Object.keys(after.attention)])) {
		const from = before.attention[name] ?? "default";
		const to = after.attention[name] ?? "default";
		if (from !== to) lines.push(`${name} attention: ${from} → ${to}`);
	}
	return lines;
}

// Generate the same preview for a conversational edit and the form. Only the server's approval path persists next.
export function propose(
	state: RulesState,
	repos: Repo[],
	login: string,
	now: string,
	change: unknown,
): { next: RulesState; summary: string } {
	const c = object(change);
	const before = state.config;
	let config = { ...before, rules: [...before.rules], attention: { ...before.attention } };
	const previous = { ...state.matches };
	let title = "Update inclusion rules";
	let undo: Revision | undefined;
	switch (c.op) {
		case "add":
		case "edit":
		case "remove": {
			object(c, c.op === "add" ? ["op", "rule"] : c.op === "remove" ? ["op", "name"] : ["op", "name", "rule"]);
			if (c.op === "add") config.rules.push(parseRule(c.rule));
			else {
				const index = config.rules.findIndex((rule) => rule.name === c.name);
				check(index !== -1, "No rule with that name");
				if (c.op === "edit") config.rules[index] = parseRule(c.rule);
				else config.rules.splice(index, 1);
			}
			break;
		}
		case "include":
		case "exclude":
		case "clear":
		case "resolve":
		case "attention": {
			object(
				c,
				c.op === "attention"
					? ["op", "repo", "value"]
					: c.op === "resolve"
						? ["op", "repo", "action"]
						: ["op", "repo"],
			);
			const key = slug(c.repo);
			if (c.op === "attention") {
				check(c.value === "all" || c.value === "mine" || c.value === "default", "Unknown attention setting");
				if (c.value === "default") delete config.attention[key];
				else config.attention[key] = c.value;
				title = "Change inbox scope";
				break;
			}
			const repo = repos.find((r) => repoName(r).toLowerCase() === key);
			if (c.op === "resolve") {
				check(repo && previous[repo.id]?.pending, "This repository is no longer pending removal");
				check(c.action === "stop" || c.action === "finish" || c.action === "keep", "Choose stop, finish or keep");
			}
			config.include = config.include.filter((name) => name !== key);
			config.exclude = config.exclude.filter((name) => name !== key);
			if (c.op === "include" || c.action === "keep") config.include.push(key);
			else if (c.op !== "clear") config.exclude.push(key);
			if (repo && previous[repo.id]) previous[repo.id] = { ...previous[repo.id], defer: c.action === "finish" };
			if (c.action === "finish") title = `Stop tracking ${key} after current work finishes`;
			break;
		}
		case "import":
			object(c, ["op", "config"]);
			config = parseConfig(c.config);
			title = "Replace configuration";
			break;
		case "undo":
			object(c, ["op"]);
			undo = state.history.at(-1);
			check(undo, "No change to undo");
			config = undo.before;
			title = "Undo last configuration change";
			break;
		default:
			throw new Error("Unsupported settings operation");
	}
	config = parseConfig(config);
	const changes = configChanges(before, config);
	// Both deferred and immediate stops use the same persistent exclusion.
	if (!changes.length) {
		for (const repo of repos) {
			const deferred = undo ? undo.deferred.includes(repo.id) : previous[repo.id]?.defer;
			if (!!state.matches[repo.id]?.defer !== !!deferred)
				changes.push(`${repoName(repo)}: stop ${deferred ? "after current work" : "now"}`);
		}
	}
	if (!changes.length && undo)
		changes.push("Discard the previous removal decision for a repository no longer available.");
	check(changes.length, "No configuration change");
	// A new condition must earn its own retained matches, even when it reuses a rule name.
	const unchanged = new Set(
		config.rules
			.filter((r) => before.rules.some((old) => JSON.stringify(old) === JSON.stringify(r)))
			.map((r) => r.name),
	);
	const revision: Revision = {
		at: now,
		summary: [title, ...changes].join("\n"),
		before,
		retained: {},
		pending: [],
		deferred: [],
	};
	for (const [id, m] of Object.entries(state.matches)) {
		if (m.retained.length) revision.retained[id] = m.retained;
		if (m.pending) revision.pending.push(id);
		if (m.defer) revision.deferred.push(id);
		const remembered = m.retained.filter((name) => unchanged.has(name));
		previous[id] = {
			...previous[id],
			included: m.included || !!undo?.pending.includes(id),
			defer: undo ? undo.deferred.includes(id) : previous[id].defer,
			retained: [...new Set([...remembered, ...(undo?.retained[id] ?? [])])],
		};
	}
	const history = undo ? state.history.slice(0, -1) : [...state.history.slice(-19), revision];
	const next = evaluate({ config, matches: previous, history }, repos, login, now);
	let added = 0,
		removed = 0,
		pending = 0;
	const effects: string[] = [];
	for (const repo of repos) {
		const old = inclusion(state, repo),
			current = next.matches[repo.id];
		let label: string;
		if (!old.included && current.included) {
			added++;
			label = "Add";
		} else if (old.included && !current.included) {
			removed++;
			label = "Stop";
		} else if (!old.pending && current.pending) {
			pending++;
			label = "Decide removal";
		} else if (old.pending && !current.pending) label = current.defer ? "Defer removal" : "Keep";
		else continue;
		effects.push(`${label} ${repoName(repo)} · ${current.reasons.join("; ")}`);
	}
	const summary = [
		title,
		`${added} added · ${removed} removed · ${pending} pending removal`,
		...changes,
		...effects,
	].join("\n");
	return { next, summary };
}
