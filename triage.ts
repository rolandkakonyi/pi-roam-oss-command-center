import type { Item, Job, Repo } from "./model.ts";
import { inclusion } from "./rules.ts";
import { type Alert, active, type Lane, type State, sessionCapacity } from "./state.ts";

const dayMs = 86_400_000;
const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const failed = (item: Item) => item.checks === "FAILURE" || item.checks === "ERROR";
const subject = (repo: Repo, item: Item) => `${repo.owner}/${repo.name}#${item.number}`;

export function authorship(item: Item) {
	return item.dependabot ? "dependabot" : item.external ? "external" : "mine";
}

export function openCounts(items: readonly Item[]) {
	const counts = { external: { issue: 0, pr: 0 }, mine: { issue: 0, pr: 0 }, dependabot: 0 };
	for (const item of items) {
		const group = authorship(item);
		if (group === "dependabot") counts.dependabot++;
		else counts[group][item.kind]++;
	}
	return counts;
}

type Triage = { lane: Lane; reason: string };

// Fresh sessions are prepended. Only infer a pairing for a one-to-one issue/PR link.
export function jobFor(state: State, item: Item): Job | undefined {
	const direct = state.jobs.find((job) => job.key === item.key);
	if (direct || !state.jobs.length) return direct;
	const issueNumber = item.kind === "issue" ? item.number : item.linked[0];
	if (!issueNumber || (item.kind === "pr" && item.linked.length !== 1)) return;
	const pulls = state.items.filter(
		(p) => p.repoId === item.repoId && p.kind === "pr" && p.linked.includes(issueNumber),
	);
	if (pulls.length !== 1 || pulls[0].linked.length !== 1) return;
	const linkedKey = item.kind === "issue" ? pulls[0].key : `${item.repoId}#${issueNumber}`;
	return state.jobs.find((job) => job.key === linkedKey);
}

export function workPlan(state: State, item: Item, fresh = false) {
	const related = fresh ? undefined : jobFor(state, item);
	const same = related?.key === item.key && related.head === item.head;
	// Only a matching, trusted PR checkout can be resumed for its linked issue.
	const linkedPR =
		item.kind === "issue" && related?.head
			? state.items.find((i) => i.key === related.key && i.head === related.head && !i.external && !i.dependabot)
			: undefined;
	const existing = same || linkedPR ? related : undefined;
	const { limit, full } = sessionCapacity(state);
	const blocked =
		full && !(existing && active(existing))
			? `Parallel session limit reached (${limit}). Wait for a session to finish or change the limit in Settings.`
			: undefined;
	return { existing, linkedPR, blocked };
}

export function canReadDraft(job: Job | undefined, item: Item) {
	return (
		job?.action === "draft" &&
		job.status === "idle" &&
		job.task.key === item.key &&
		job.task.updatedAt === item.updatedAt &&
		(item.kind !== "pr" || job.head === item.head)
	);
}

function pullRequest(repo: Repo, item: Item, mine: boolean): Triage {
	if (failed(item)) return { lane: "attention", reason: "Checks failed" };
	if (item.mergeState === "DIRTY") return { lane: "attention", reason: "Merge conflicts" };
	if (item.mergeState === "BEHIND") return { lane: "attention", reason: "Branch needs an update" };
	if (item.review === "CHANGES_REQUESTED")
		return { lane: mine || item.dependabot ? "attention" : "waiting", reason: "Reviewer requested changes" };
	if (item.draft || item.mergeState === "DRAFT")
		return {
			lane: mine ? "attention" : "waiting",
			reason: mine ? "Your draft" : "Waiting for the author to finish the draft",
		};
	if (item.review === "REVIEW_REQUIRED") return { lane: mine ? "waiting" : "attention", reason: "Review required" };
	if (item.checks && item.checks !== "SUCCESS") return { lane: "waiting", reason: "Waiting for checks" };
	if (item.review && item.review !== "APPROVED") return { lane: "waiting", reason: "Review status not confirmed" };
	if (item.mergeState === "BLOCKED")
		return { lane: "attention", reason: "GitHub blocks merging; no specific blocker reported" };
	if (item.mergeState === "UNSTABLE") return { lane: "attention", reason: "GitHub reports unstable checks" };
	if (item.mergeState !== "CLEAN" || !item.head)
		return { lane: "waiting", reason: "Merge readiness not confirmed by GitHub" };
	if (repo.permission === "READ" || repo.permission === "TRIAGE")
		return { lane: "waiting", reason: "Needs a maintainer with write access to merge" };
	return {
		lane: "ready",
		reason: item.review === "APPROVED" ? "Approved and mergeable" : "Mergeable; no approval recorded",
	};
}

export function classify(state: State, item: Item, now = new Date().toISOString()): Triage {
	const repo = state.repos.find((r) => r.id === item.repoId);
	if (!repo || repo.archived)
		return { lane: "other", reason: repo ? "Archived repository" : "Repository no longer accessible" };
	const scope = inclusion(state.rules, repo);
	if (!scope.included) return { lane: "other", reason: "Repository not tracked" };
	const job = jobFor(state, item);
	const personal = scope.attention === "all" || (scope.attention === "default" && sameLogin(repo.owner, state.login));
	if (!personal && !item.involved && !job) return { lane: "other", reason: "Not assigned, mentioned or involved" };
	if (Date.parse(state.snoozes[item.key]) > Date.parse(now))
		return { lane: "snoozed", reason: `Snoozed until ${state.snoozes[item.key]}` };
	const intervention = job && jobReason(job);
	if (intervention) return { lane: "attention", reason: intervention };
	const working = job?.status === "working";
	const active = Date.parse(item.updatedAt) > Date.parse(now) - 30 * dayMs;
	if (!working && !active) return { lane: "backlog", reason: "No activity in 30 days" };
	const mine = sameLogin(item.author, state.login);
	const replied = item.comments > 0 && sameLogin(item.lastActor, state.login);
	const result: Triage =
		item.kind === "pr"
			? pullRequest(repo, item, mine)
			: replied
				? { lane: "waiting", reason: "You replied last" }
				: { lane: "attention", reason: item.comments ? "New activity in the conversation" : "Issue needs triage" };
	if (working) {
		if (item.comments > 0 && !replied && !item.dependabot && Date.parse(item.updatedAt) > Date.parse(job.updatedAt))
			return { lane: "attention", reason: "New activity while the agent is working" };
		if (!failed(item) && result.lane !== "ready") return { lane: "working", reason: "Agent working" };
	}
	if (
		item.dependabot &&
		!failed(item) &&
		!["DIRTY", "BEHIND", "UNSTABLE"].includes(item.mergeState) &&
		item.review !== "CHANGES_REQUESTED"
	)
		return { lane: "other", reason: "In the Dependabot queue" };
	return result;
}

function weekAgo(day: string): string {
	return new Date(Date.parse(day) - 7 * dayMs).toISOString().slice(0, 10);
}

export function growth(state: State, repo: Repo): number | null {
	const history = state.stars[repo.id];
	const latest = history?.at(-1);
	if (!latest) return null;
	const baseline = weekAgo(latest.day);
	const prior = history.find((sample) => sample.day === baseline);
	return prior ? repo.stars - prior.count : null;
}

function withAlerts(state: State, additions: Alert[]): State {
	if (additions.length === 0) return state;
	const ids = new Set(state.alerts.map((a) => a.id));
	return { ...state, alerts: [...additions.filter((a) => !ids.has(a.id)), ...state.alerts].slice(0, 200) };
}

function jobReason(job: Job): string | undefined {
	if (job.status === "needs-you") return "Agent needs your input";
	if (job.status === "failed") return "Agent session failed";
}

export function jobAlerts(previous: State, next: State, now: string): State {
	if (!previous.lastSync || !sameLogin(previous.login, next.login)) return next;
	const before = new Map(previous.jobs.map((j) => [j.session, j.status]));
	const additions: Alert[] = [];
	for (const job of next.jobs) {
		const reason = jobReason(job);
		if (!reason || before.get(job.session) === job.status) continue;
		const item = next.items.find((i) => i.key === job.task.key);
		const repo = item && next.repos.find((r) => r.id === item.repoId);
		const label = repo && item ? subject(repo, item) : job.task.key;
		additions.push({
			id: `${now}:job:${job.session}:${job.status}`,
			at: now,
			read: false,
			key: job.task.key,
			text: `${label}: ${reason}`,
		});
	}
	return withAlerts(next, additions);
}

export function reconcile(previous: State, next: State, now: string): State {
	const notify = previous.lastSync && sameLogin(previous.login, next.login);
	const priorRepos = new Map(previous.repos.map((r) => [r.id, r]));
	const additions: Alert[] = [];
	const day = now.slice(0, 10);
	const earliest = weekAgo(day);
	const stars: State["stars"] = { ...next.stars };
	for (const repo of next.repos) {
		const old = priorRepos.get(repo.id);
		const history = next.stars[repo.id] ?? [];
		const seenStar = history.at(-1)?.seenStar ?? (old?.stars ?? 0) > 0;
		const sample = { day, count: repo.stars, seenStar: seenStar || repo.stars > 0 };
		stars[repo.id] = [...history.filter((s) => s.day >= earliest && s.day < day), sample];
		if (!notify || !old) continue;
		const scope = inclusion(next.rules, repo);
		const label = `${repo.owner}/${repo.name}`;
		if (scope.included && !seenStar && repo.stars > 0)
			additions.push({ id: `star:${repo.id}`, at: now, read: false, text: `${label} received its first star` });
		if (scope.pending && !inclusion(previous.rules, old).pending)
			additions.push({
				id: `${now}:pending:${repo.id}`,
				at: now,
				read: false,
				text: `${label} no longer matches your rules. Choose whether to keep tracking it.`,
			});
	}
	const state = reconcileItems(previous, { ...next, stars }, now);
	return jobAlerts(previous, withAlerts(state, additions), now);
}

export function reconcileItems(previous: State, next: State, now: string): State {
	const notify = previous.lastSync && sameLogin(previous.login, next.login);
	const priorItems = new Map(previous.items.map((i) => [i.key, i]));
	const repos = new Map(next.repos.map((repo) => [repo.id, repo]));
	const additions: Alert[] = [];
	const snoozes: State["snoozes"] = {};
	const state = { ...next, snoozes };
	if (next.queue.length < previous.queue.length) {
		const queued = new Set(next.queue.map((entry) => entry.key));
		for (const { key } of previous.queue) {
			const prior = priorItems.get(key);
			const repo = prior && repos.get(prior.repoId);
			if (!prior || !repo || !inclusion(next.rules, repo).included || queued.has(key)) continue;
			additions.push({
				id: `${now}:queue:${key}`,
				at: now,
				read: false,
				text: `${subject(repo, prior)}: Review not started. The pull request is no longer open.`,
			});
		}
	}
	for (const item of next.items) {
		const old = priorItems.get(item.key);
		const reply =
			old &&
			item.comments > old.comments &&
			!sameLogin(item.lastActor, next.login) &&
			!(item.dependabot && sameLogin(item.author, item.lastActor));
		const failure = old && failed(item) && (!failed(old) || item.head !== old.head);
		const until = next.snoozes[item.key];
		if (until && Date.parse(until) > Date.parse(now) && !reply && !failure) {
			snoozes[item.key] = until;
			continue;
		}
		if (!notify) continue;
		const repo = repos.get(item.repoId);
		if (!repo) continue;
		const triage = classify(state, item, now);
		if (triage.lane === "other" || triage.lane === "backlog") continue;
		let message: string | undefined;
		if (!old) {
			if (
				Date.parse(item.createdAt) > Date.parse(previous.lastSync) &&
				(triage.lane === "attention" || triage.lane === "ready")
			)
				message = item.kind === "issue" ? "New issue" : "New pull request";
		} else if (failure) message = "Checks failed";
		else if (reply) message = `${item.lastActor} replied`;
		else if (!old.involved && item.involved && !sameLogin(item.lastActor, next.login))
			message = "You’re now involved";
		else if (item.kind === "pr") {
			// Compare GitHub states, not lanes: waking a snooze or finishing a job is not a new merge event.
			const mine = sameLogin(item.author, next.login);
			const prior = pullRequest(repo, old, mine);
			const current = pullRequest(repo, item, mine);
			if (triage.lane === "ready" && prior.lane !== "ready") message = "Ready to merge";
			else if (current.lane === "attention" && current.reason !== prior.reason) message = current.reason;
		}
		if (message)
			additions.push({
				id: `${now}:item:${item.key}`,
				at: now,
				read: false,
				key: item.key,
				text: `${subject(repo, item)}: ${message}`,
			});
	}
	return withAlerts(state, additions);
}
