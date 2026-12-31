// GitHub IDs are stable across renames. Item keys are `${repository.id}#${number}`.
export type Repo = {
	id: string;
	name: string;
	owner: string;
	stars: number;
	forks: number;
	topics: string[];
	language: string;
	permission: "ADMIN" | "MAINTAIN" | "WRITE" | "TRIAGE" | "READ";
	archived: boolean;
	fork: boolean;
	template: boolean;
	updatedAt: string;
};
export type Comment = { author: string; body: string; createdAt: string; url: string };
export type Item = {
	key: string;
	repoId: string;
	number: number;
	kind: "issue" | "pr";
	title: string;
	author: string;
	url: string;
	updatedAt: string;
	createdAt: string;
	labels: string[];
	involved: boolean;
	lastActor: string;
	comments: number;
	draft: boolean;
	head: string;
	external: boolean;
	dependabot: boolean;
	mergeState: string;
	review: string;
	checks: string;
	linked: number[];
};
export type DiffStats = { additions: number; deletions: number; changedFiles: number };
export type Detail = {
	item: Item;
	status: "OPEN" | "MERGED" | "CLOSED";
	body: string;
	comments: Comment[];
	diff: string;
	stats?: DiffStats;
	checks: string[];
	truncated: boolean;
};
export type Mutation = { kind: "reply"; body: string } | { kind: "close" } | { kind: "merge" };
export type WorkAction = "investigate" | "plan" | "implement" | "review" | "draft" | "fix";
export type Job = {
	// The checkout stays pinned to its PR even when the latest task targets a linked issue.
	key: string;
	task: Pick<Item, "key" | "updatedAt">;
	session: string;
	project: string;
	folder: string;
	action: WorkAction;
	head: string;
	status: "working" | "idle" | "needs-you" | "failed";
	updatedAt: string;
};
