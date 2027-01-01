import type { Item, Job, Mutation, Repo, WorkAction } from "./model.ts";
import type { RulesState } from "./rules.ts";
export type Section = "inbox" | "repositories" | "work" | "dependabot" | "trending" | "notifications" | "settings";
export type View = {
	section: Section;
	filter: string;
	repoId: string;
	authorship?: "all" | "mine" | "external";
	selected: string[];
};
export type Alert = { id: string; at: string; text: string; key?: string; read: boolean };
export type Proposal = {
	id: string;
	title: string;
	summary: string;
	createdAt: string;
	// Display hints for the dashboard; native requests retain their original receipt format.
	review?: {
		open: string;
		confirm: string;
		target?: string;
		reply?: { key: string; body: string; title: string; head: string };
	};
};
export type QueueEntry = { key: string; head: string; group: string };
export type State = {
	login: string;
	dashboardSession: string;
	repos: Repo[];
	rules: RulesState;
	items: Item[];
	// Keep the selected pane readable without treating a completed item as an open target.
	completed?: { item: Item; status: "CLOSED" | "MERGED" };
	jobs: Job[];
	sessionLimit?: number;
	queue: QueueEntry[];
	snoozes: Record<string, string>;
	alerts: Alert[];
	stars: Record<string, { day: string; count: number; seenStar?: boolean }[]>;
	lastSync: string;
	error: string;
	suspended: boolean;
	view: View;
	proposal?: Proposal;
};
export type Command =
	| { op: "refresh" }
	| { op: "reviewWorktrees" }
	| { op: "connect"; login?: string }
	| { op: "session" }
	| { op: "sessionLimit"; limit: number }
	| { op: "navigate"; view: View }
	| { op: "rules"; change: unknown }
	| { op: "snooze"; keys: string[]; until: string }
	| { op: "read"; ids: string[] }
	| { op: "work"; key: string; action: WorkAction; fresh?: boolean; checkout?: string }
	| { op: "readDraft"; key: string }
	| { op: "batch"; keys: string[] }
	| { op: "publish"; key: string; mutation: Mutation }
	| { op: "approve"; id: string }
	| { op: "cancel"; id: string };
export const defaultSessionLimit = 3;
export const maxSessionLimit = 16;

export function active(job: Job) {
	return job.status === "working" || job.status === "needs-you";
}

export function sessionCapacity(state: State) {
	const used = state.jobs.filter(active).length;
	const limit = state.sessionLimit ?? defaultSessionLimit;
	return { used, limit, full: used >= limit };
}

export type Lane = "attention" | "waiting" | "ready" | "working" | "backlog" | "snoozed" | "other";
