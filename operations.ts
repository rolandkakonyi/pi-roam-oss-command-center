import { randomUUID } from "node:crypto";
import type { Item, Repo } from "./model.ts";
import { inclusion, initialRules, propose, repoName } from "./rules.ts";
import { active, type Command, type Proposal, type State, sessionCapacity } from "./state.ts";
import { workPlan } from "./triage.ts";
import { dependencyGroup, type ReviewedTree } from "./work.ts";

export type Proposed =
	| { op: "removeWorktrees"; trees: ReviewedTree[]; skipped: string[] }
	| Extract<Command, { op: "rules" | "sessionLimit" | "batch" | "work" | "publish" | "snooze" }>;
export type Data = {
	state: State;
	pending?: { command: Proposed; binding: string };
	research: Record<string, string>;
	groups: Record<string, string>;
};

export function empty(): Data {
	return {
		research: {},
		groups: {},
		state: {
			login: "",
			dashboardSession: "",
			repos: [],
			rules: initialRules(),
			items: [],
			jobs: [],
			queue: [],
			snoozes: {},
			alerts: [],
			stars: {},
			lastSync: "",
			error: "",
			suspended: false,
			view: { section: "inbox", filter: "", repoId: "", selected: [] },
		},
	};
}

export function target(state: State, key: string) {
	const item = state.items.find((i) => i.key === key);
	const repo = state.repos.find((r) => r.id === item?.repoId);
	if (!repo || !item || !inclusion(state.rules, repo).included)
		throw new Error("Item no longer tracked. Refresh and choose an open issue or PR.");
	return { item, repo };
}
export function eligible(state: State, key: string) {
	const result = target(state, key);
	if (result.repo.archived) throw new Error("Archived repository. No work or GitHub actions allowed.");
	return result;
}
export function checkedWorkPlan(state: State, item: Item, fresh?: boolean) {
	const plan = workPlan(state, item, fresh);
	if (plan.blocked) throw new Error(plan.blocked);
	return plan;
}

export function needsApproval(state: State, command: Proposed) {
	switch (command.op) {
		case "work": {
			const { item, repo } = eligible(state, command.key);
			checkedWorkPlan(state, item, command.fresh);
			return (
				!!command.checkout ||
				item.external ||
				item.dependabot ||
				repo.owner.toLowerCase() !== state.login.toLowerCase()
			);
		}
		case "snooze":
			return command.keys.length > 1;
		default:
			return true;
	}
}
export function describe(state: State, command: Proposed, now: string) {
	const refs: string[] = [];
	const destinations: string[] = [];
	const subject = (key: string) => {
		const { item: i, repo: r } = command.op === "snooze" ? target(state, key) : eligible(state, key);
		refs.push(JSON.stringify([i.key, i.updatedAt, i.head, i.draft, i.mergeState, i.review, i.checks, r.permission]));
		const destination = `${repoName(r)}#${i.number}`;
		destinations.push(destination);
		return [`${destination} · ${i.title}`, i.head ? `Head: ${i.head}` : ""].filter(Boolean).join("\n");
	};
	let title: string, summary: string;
	let review: NonNullable<Proposal["review"]>;
	switch (command.op) {
		case "removeWorktrees": {
			const count = command.trees.length;
			title = "Remove archived worktrees?";
			review = { open: "Review unused worktrees", confirm: `Remove ${count} worktree${count === 1 ? "" : "s"}` };
			summary = [
				"Delete these local checkouts and their Work entries. Branches and archived sessions stay. To resume, recreate the checkout or start fresh.",
				...command.trees.map(
					(t) =>
						`${t.folder}\n${t.branch} · ${t.head}${t.dependencies ? "\nAlso delete all of node_modules/" : ""}`,
				),
				...command.skipped.map((message) => `Keep: ${message}`),
			].join("\n\n");
			refs.push(JSON.stringify(command.trees));
			break;
		}
		case "sessionLimit": {
			const { limit } = sessionCapacity(state);
			if (limit === command.limit) throw new Error("The session limit is already set to this value.");
			title = "Change the parallel session limit?";
			review = { open: "Review limit", confirm: `Set limit to ${command.limit}` };
			summary =
				`Parallel work sessions: ${limit} → ${command.limit}. ` +
				(command.limit > limit
					? "More approved reviews can run at once and use inference credits."
					: "Existing sessions will continue. New work waits for capacity.");
			break;
		}
		case "rules":
			title = "Apply configuration changes?";
			review = { open: "Review rules", confirm: "Apply changes" };
			summary = propose(state.rules, state.repos, state.login, now, command.change).summary;
			break;
		case "work":
			title = `Authorize ${command.action} in a local worktree?`;
			review = { open: "Review session", confirm: "Authorize session" };
			summary = [
				subject(command.key),
				command.checkout ? `Use checkout: ${command.checkout}` : "",
				command.fresh ? "Start a fresh session." : "Resume the matching session or start one.",
				"This trusts a local coding agent with shell access. Repository code and dependency scripts can run. Pushing to someone else's repository or branch requires separate permission.",
			]
				.filter(Boolean)
				.join("\n");
			break;
		case "batch": {
			const entries = command.keys.map((key) => {
				const { item } = eligible(state, key);
				if (!item.dependabot || !item.head) throw new Error("Select only open Dependabot PRs.");
				return subject(key);
			});
			const count = `${entries.length} ${entries.length === 1 ? "review" : "reviews"}`;
			title = `Authorize ${entries.length} dependency ${entries.length === 1 ? "review" : "reviews"}?`;
			review = { open: "Review batch", confirm: `Start ${count}` };
			summary = [
				`Each PR runs in its own worktree. Installing dependencies may execute third-party code. Shared research. Current parallel session limit: ${sessionCapacity(state).limit}. No merge is authorized.`,
				...entries,
			].join("\n\n");
			break;
		}
		case "snooze":
			title = command.until ? `Snooze until ${command.until}?` : "Wake selected items?";
			review = { open: "Review items", confirm: command.until ? "Snooze items" : "Wake items" };
			summary = command.keys.map(subject).join("\n");
			break;
		case "publish": {
			const m = command.mutation;
			if (m.kind === "reply") {
				title = "Post this public reply?";
				const { item } = eligible(state, command.key);
				review = {
					open: "Review reply",
					confirm: "Post public reply",
					reply: { key: command.key, body: m.body, title: item.title, head: item.head },
				};
			} else if (m.kind === "merge") {
				title = "Merge this pull request?";
				review = { open: "Review merge", confirm: "Merge PR" };
			} else {
				title = "Close this issue?";
				review = { open: "Review closure", confirm: "Close issue" };
			}
			summary =
				subject(command.key) +
				(m.kind === "reply"
					? `\n\n${m.body}`
					: m.kind === "merge"
						? "\nPrefer squash, then merge commit, then rebase, as permitted by the repository."
						: "");
			break;
		}
	}
	if (destinations.length)
		review.target =
			destinations.length === 1 ? destinations[0] : `${destinations[0]} and ${destinations.length - 1} more`;
	return { title, summary, review, binding: JSON.stringify([state.login, title, summary, refs]) };
}
export function offer(data: Data, command: Proposed, now: string): Proposal {
	if (data.state.proposal) throw new Error("Resolve the current proposal first.");
	const { title, summary, review, binding } = describe(data.state, command, now);
	const proposal = { id: randomUUID(), title, summary, createdAt: now, review };
	data.pending = { command, binding };
	data.state.proposal = proposal;
	return proposal;
}

export function resolve(data: Data, id: string, approved: boolean, now: string) {
	const { state, pending } = data;
	if (!pending || state.proposal?.id !== id) throw new Error("Proposal already resolved or replaced.");
	delete state.proposal;
	delete data.pending;
	if (!approved) return;
	const { command, binding } = pending;
	if (binding !== describe(state, command, now).binding)
		throw new Error("Proposal changed. Review the current data and try again.");
	return command;
}

export function verifyCurrent(old: Item, current: Item) {
	if (
		old.key !== current.key ||
		old.head !== current.head ||
		old.updatedAt !== current.updatedAt ||
		old.external !== current.external ||
		old.dependabot !== current.dependabot
	)
		throw new Error("The item has changed. Refresh and review it again.");
}

export function groupFor(data: Data, key: string) {
	return dependencyGroup(eligible(data.state, key).item);
}
export function busyGroup(data: Data, group: string) {
	return !data.research[group] && data.state.jobs.some((j) => active(j) && data.groups[j.session] === group);
}
export function enqueue(data: Data, keys: string[]) {
	const { state } = data;
	const entries = keys.map((key) => {
		const { item } = eligible(state, key);
		if (
			!item.dependabot ||
			!item.head ||
			state.queue.some((q) => q.key === key) ||
			state.jobs.some((j) => active(j) && j.key === key)
		)
			throw new Error("Only queue open Dependabot PRs that are not already running or queued.");
		return { key, head: item.head, group: groupFor(data, key) };
	});
	if (new Set(keys).size !== keys.length) throw new Error("Duplicate PR.");
	for (const { group } of entries)
		if (
			!state.queue.some((q) => q.group === group) &&
			!state.jobs.some((j) => active(j) && data.groups[j.session] === group)
		)
			delete data.research[group];
	state.queue.push(...entries);
}

export function workSummary(repo: Repo, item: Item) {
	return `${repoName(repo)}#${item.number} · ${item.title.slice(0, 100)}`;
}
