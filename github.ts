import childProcess from "node:child_process";
import type { Comment, Detail, DiffStats, Item, Mutation, Repo } from "./model.ts";

const host = "github.com";
const api = `https://api.${host}`;
export const authError = "GitHub authentication unavailable. Check your account in gh auth status.";
const rateError = "GitHub API limit reached. Try refreshing later.";
const stale = "This item changed. Refresh and review it again.";
const invalid = "Incomplete response from GitHub. Try refreshing again.";

// Keep credentials in the server process only. Neither inherited token overrides nor
// CLI diagnostic output should select another account or appear in the dashboard.
function gh(args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		childProcess.execFile(
			"gh",
			args,
			{
				env: {
					...process.env,
					GH_TOKEN: undefined,
					GITHUB_TOKEN: undefined,
					GH_DEBUG: undefined,
					GH_PROMPT_DISABLED: "1",
				},
				timeout: 15000,
				maxBuffer: 16384,
				encoding: "utf8",
			},
			(error, stdout) => {
				if (error || !stdout.trim()) reject(new Error(authError));
				else resolve(stdout.trim());
			},
		);
	});
}

type Actor = { login: string };
type Nodes<T> = { nodes: T[] };
type Page<T> = Nodes<T> & { pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type Repository = {
	id: string;
	owner: Actor;
	name: string;
	visibility: string;
	isArchived: boolean;
	viewerPermission: Repo["permission"] | null;
};
type Discovery = Repository & {
	stargazerCount: number;
	forkCount: number;
	isFork: boolean;
	isTemplate: boolean;
	updatedAt: string;
	primaryLanguage: { name: string } | null;
	repositoryTopics: Nodes<{ topic: { name: string } }>;
};
type Message = { author: Actor | null; createdAt: string; body: string; url: string };
type Context = { name: string; status: string; conclusion: string | null } | { context: string; state: string };
type Rollup = { state: string; contexts?: Page<Context> };
type Thread = {
	id: string;
	number: number;
	state: Detail["status"];
	title: string;
	author: (Actor & { __typename: string }) | null;
	url: string;
	body: string;
	updatedAt: string;
	createdAt: string;
	labels: Nodes<{ name: string }>;
	assignees: Nodes<Actor>;
	participants: Nodes<Actor>;
	comments: Nodes<Message> & { totalCount: number };
};
type Pull = Thread & {
	isDraft: boolean;
	headRefOid: string;
	mergeStateStatus: string;
	reviewDecision: string | null;
	commits: Nodes<{ commit: { statusCheckRollup: Rollup | null } }>;
	reviewRequests: Nodes<{ requestedReviewer: Partial<Actor> | null }>;
	reviews: Nodes<Message> & { totalCount: number };
	closingIssuesReferences: Nodes<{ repository: { id: string }; number: number }>;
};
type Inbox = Repository & { issues?: Page<Thread>; pullRequests?: Page<Pull> };
type Current = Repository & {
	squashMergeAllowed: boolean;
	mergeCommitAllowed: boolean;
	rebaseMergeAllowed: boolean;
	issue?: Thread | null;
	pullRequest?: (Pull & DiffStats) | null;
};
const repoFields = "id owner{login} name visibility isArchived viewerPermission";
const page = "pageInfo{hasNextPage endCursor}";
const listRepos = `query Discover($after:String){
 viewer {login repositories(first:100, after:$after, privacy:PUBLIC,
   ownerAffiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER]) {
   ${page} nodes {${repoFields} stargazerCount forkCount isFork isTemplate updatedAt
    primaryLanguage{name} repositoryTopics(first:20){nodes{topic{name}}}
   }
 }} rateLimit{remaining}
}`;

function fields(pull: boolean, detail = false) {
	const messages = "totalCount nodes{author{login} createdAt body url}";
	const thread = `id number state title author{login __typename} url body updatedAt createdAt
  labels(first:50){nodes{name}} assignees(first:20){nodes{login}} participants(first:100){nodes{login}}
  comments(last:${detail ? 30 : 1}){${messages}}`;
	if (!pull) return thread;
	const contexts = detail
		? `contexts(first:100){${page} nodes{
    ... on CheckRun{name status conclusion} ... on StatusContext{context state}
   }}`
		: "";
	return `${thread} isDraft headRefOid mergeStateStatus reviewDecision
   ${detail ? "additions deletions changedFiles" : ""}
   commits(last:1){nodes{commit{statusCheckRollup{state ${contexts}}}}}
   reviewRequests(first:100){nodes{requestedReviewer{... on User{login}}}}
   reviews(last:${detail ? 20 : 1}){${messages}}
   closingIssuesReferences(first:50){nodes{number repository{id}}}`;
}
const listItems = `query Inbox($owner:String!,$name:String!,$issues:Boolean!,$pulls:Boolean!,$i:String,$p:String,$count:Int!){
 viewer{login} rateLimit{remaining}
 repository(owner:$owner,name:$name){${repoFields}
  issues(states:[OPEN],first:$count,after:$i) @include(if:$issues){${page} nodes{${fields(false)}}}
  pullRequests(states:[OPEN],first:$count,after:$p) @include(if:$pulls){${page} nodes{${fields(true)}}}
 }
}`;
function cursor<T>(connection: Page<T>, previous: string | null) {
	if (!connection.pageInfo.hasNextPage) return null;
	const next = connection.pageInfo.endCursor;
	if (!next || next === previous) throw new Error(invalid);
	return next;
}
function sameLogin(a: string, b: string) {
	return a.toLowerCase() === b.toLowerCase();
}
function checkRepository<T extends Repository>(repo: Repo, live: T | null): asserts live is T {
	if (
		!live ||
		live.id !== repo.id ||
		live.visibility !== "PUBLIC" ||
		live.owner.login !== repo.owner ||
		live.name !== repo.name
	) {
		throw new Error("Public repository no longer available at this location. Refresh the dashboard.");
	}
}
function asItem(repo: Repo, thread: Thread, login: string): Item {
	const pull = "headRefOid" in thread ? (thread as Pull) : undefined;
	const author = thread.author?.login ?? "ghost";
	const dependabot = thread.author?.__typename === "Bot" && (author === "dependabot" || author === "dependabot[bot]");
	const mine = (actor: Actor) => sameLogin(actor.login, login);
	const comment = thread.comments.nodes.at(-1);
	const review = pull?.reviews.nodes.at(-1);
	const last = review && (!comment || review.createdAt > comment.createdAt) ? review : comment;
	const mentioned = [thread.body, comment?.body, review?.body].some((body) =>
		body?.match(/@[\w-]+/g)?.some((name) => sameLogin(name.slice(1), login)),
	);
	const involved =
		sameLogin(author, login) ||
		thread.assignees.nodes.some(mine) ||
		thread.participants.nodes.some(mine) ||
		mentioned ||
		!!pull?.reviewRequests.nodes.some((r) => sameLogin(r.requestedReviewer?.login ?? "", login));
	return {
		key: `${repo.id}#${thread.number}`,
		repoId: repo.id,
		number: thread.number,
		kind: pull ? "pr" : "issue",
		title: thread.title,
		author,
		url: thread.url,
		createdAt: thread.createdAt,
		updatedAt: thread.updatedAt,
		labels: thread.labels.nodes.map((l) => l.name),
		involved,
		lastActor: last?.author?.login ?? author,
		comments: thread.comments.totalCount + (pull?.reviews.totalCount ?? 0),
		draft: pull?.isDraft ?? false,
		head: pull?.headRefOid ?? "",
		external: !dependabot && !sameLogin(author, login),
		dependabot,
		mergeState: pull?.mergeStateStatus ?? "",
		review: pull?.reviewDecision ?? "",
		checks: pull?.commits.nodes[0]?.commit.statusCheckRollup?.state ?? "",
		linked:
			pull?.closingIssuesReferences.nodes
				.filter((issue) => issue.repository.id === repo.id)
				.map((issue) => issue.number) ?? [],
	};
}

// GitHub may return very large diffs. Stop reading once the preview is full.
async function preview(response: Response) {
	if (!response.ok) return { diff: "", truncated: true };
	const reader = response.body?.getReader();
	if (!reader) throw new Error(invalid);
	const decoder = new TextDecoder();
	let remaining = 256 * 1024;
	let diff = "";
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return { diff: diff + decoder.decode(), truncated: false };
			diff += decoder.decode(value.subarray(0, remaining), { stream: true });
			remaining -= value.length;
			if (remaining < 0) {
				await reader.cancel();
				return { diff, truncated: true };
			}
		}
	} catch {
		throw new Error("Could not read the GitHub diff.");
	}
}

export class Github {
	readonly #login: string;
	#credential?: Promise<string>;
	#limited = false;
	constructor(login: string) {
		if (!/^[\w-]+$/.test(login)) throw new Error(authError);
		this.#login = login;
	}
	static async active(): Promise<string> {
		return gh(["api", "--hostname", host, "user", "--jq", ".login"]);
	}
	async #request(path: string, body?: string): Promise<Response> {
		if (this.#limited) throw new Error(rateError);
		this.#credential ??= gh(["auth", "token", "--hostname", host, "--user", this.#login]);
		const token = await this.#credential;
		const response = await fetch(`${api}/${path}`, {
			redirect: "error",
			signal: AbortSignal.timeout(30000),
			method: body ? "POST" : "GET",
			body,
			headers: {
				Authorization: `Bearer ${token}`,
				"User-Agent": "pi-roam-oss-command-center",
				Accept: body ? "application/vnd.github+json" : "application/vnd.github.diff",
				"Content-Type": "application/json",
			},
		}).catch(() => {
			throw new Error("GitHub request failed. Check your connection and refresh.");
		});
		if (response.status === 401) throw new Error(authError);
		if (response.status === 429 || (!response.ok && response.headers.get("x-ratelimit-remaining") === "0")) {
			this.#limited = true;
			throw new Error(rateError);
		}
		// GitHub can decline the diff media type for large PRs. Keep the GraphQL discussion and totals.
		if (!body && response.status === 406) return response;
		if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}. Check permissions and refresh.`);
		return response;
	}
	async #graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
		const response = await this.#request("graphql", JSON.stringify({ query, variables }));
		const result = (await response.json().catch(() => {
			throw new Error(invalid);
		})) as {
			data?: T & { viewer?: Actor; rateLimit?: { remaining: number } };
			errors?: { type?: string }[];
		};
		if (result.errors?.some((e) => e.type === "RATE_LIMITED")) {
			this.#limited = true;
			throw new Error(rateError);
		}
		if (!result.data || result.errors?.length)
			throw new Error("GitHub rejected the request. Check access and refresh.");
		if (query.startsWith("query") && !sameLogin(result.data.viewer?.login ?? "", this.#login))
			throw new Error(authError);
		if (result.data.rateLimit && result.data.rateLimit.remaining < 20) this.#limited = true;
		return result.data;
	}
	async verify(): Promise<void> {
		this.#credential = undefined;
		await this.#graphql("query Identity{viewer{login}}");
	}
	async repos(): Promise<Repo[]> {
		const repos: Repo[] = [];
		let after: string | null = null;
		do {
			const { viewer }: { viewer: { repositories: Page<Discovery> } } = await this.#graphql(listRepos, { after });
			for (const repo of viewer.repositories.nodes) {
				if (repo.visibility !== "PUBLIC") continue;
				repos.push({
					id: repo.id,
					name: repo.name,
					owner: repo.owner.login,
					stars: repo.stargazerCount,
					forks: repo.forkCount,
					topics: repo.repositoryTopics.nodes.map((n) => n.topic.name),
					language: repo.primaryLanguage?.name ?? "",
					permission: repo.viewerPermission ?? "READ",
					archived: repo.isArchived,
					fork: repo.isFork,
					template: repo.isTemplate,
					updatedAt: repo.updatedAt,
				});
			}
			after = cursor(viewer.repositories, after);
		} while (after);
		return repos;
	}
	async items(repo: Repo): Promise<Item[]> {
		const items: Item[] = [];
		let i: string | null = null;
		let p: string | null = null;
		do {
			const firstPage: boolean = i === null && p === null;
			const loadIssues: boolean = firstPage || i !== null;
			const loadPulls: boolean = firstPage || p !== null;
			const { repository }: { repository: Inbox | null } = await this.#graphql(listItems, {
				owner: repo.owner,
				name: repo.name,
				i,
				p,
				// GitHub bills nested connections by requested page size even on quiet repositories.
				count: firstPage ? 10 : 50,
				issues: loadIssues,
				pulls: loadPulls,
			});
			checkRepository(repo, repository);
			const { issues, pullRequests }: Inbox = repository;
			if ((loadIssues && !issues) || (loadPulls && !pullRequests)) throw new Error(invalid);
			for (const item of [...(issues?.nodes ?? []), ...(pullRequests?.nodes ?? [])])
				items.push(asItem(repo, item, this.#login));
			i = issues ? cursor(issues, i) : null;
			p = pullRequests ? cursor(pullRequests, p) : null;
		} while (i || p);
		return items;
	}
	async #read(repo: Repo, item: Item, detail = false) {
		if (item.repoId !== repo.id || item.key !== `${repo.id}#${item.number}`) throw new Error(stale);
		const pull = item.kind === "pr";
		const { repository } = await this.#graphql<{ repository: Current | null }>(
			`query Current($owner:String!,$name:String!,$number:Int!){
   viewer{login} rateLimit{remaining}
   repository(owner:$owner,name:$name){${repoFields} squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed
    ${pull ? "pullRequest" : "issue"}(number:$number){${fields(pull, detail)}}
   }
  }`,
			{ owner: repo.owner, name: repo.name, number: item.number },
		);
		checkRepository(repo, repository);
		if (!detail && (repository.isArchived || repository.viewerPermission !== repo.permission))
			throw new Error("Repository permissions changed or archived. Refresh before continuing.");
		const thread = pull ? repository.pullRequest : repository.issue;
		if (!thread || thread.number !== item.number) throw new Error(stale);
		const completed = thread.state === "CLOSED" || (pull && thread.state === "MERGED");
		if (thread.state !== "OPEN" && !(detail && completed)) throw new Error(stale);
		return { repository, thread, current: asItem(repo, thread, this.#login) };
	}
	async current(repo: Repo, item: Item): Promise<Item> {
		return (await this.#read(repo, item)).current;
	}
	async detail(repo: Repo, item: Item): Promise<Detail> {
		const { repository, thread, current } = await this.#read(repo, item, true);
		const pull = repository.pullRequest;
		const reviews = pull?.reviews;
		const comments: Comment[] = [...thread.comments.nodes, ...(reviews?.nodes ?? [])]
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
			.map((m) => ({ author: m.author?.login ?? "ghost", body: m.body, createdAt: m.createdAt, url: m.url }));
		const contexts = pull?.commits.nodes[0]?.commit.statusCheckRollup?.contexts;
		const checks =
			contexts?.nodes.map((c) =>
				"name" in c ? `${c.name}: ${c.conclusion ?? c.status}` : `${c.context}: ${c.state}`,
			) ?? [];
		const patch =
			pull && thread.state === "OPEN"
				? await preview(
						await this.#request(
							`repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/pulls/${item.number}`,
						),
					)
				: { diff: "", truncated: false };
		return {
			item: current,
			status: thread.state,
			body: thread.body,
			comments,
			checks,
			diff: patch.diff,
			stats: pull
				? { additions: pull.additions, deletions: pull.deletions, changedFiles: pull.changedFiles }
				: undefined,
			truncated:
				patch.truncated ||
				!!contexts?.pageInfo.hasNextPage ||
				comments.length < thread.comments.totalCount + (reviews?.totalCount ?? 0),
		};
	}
	async mutate(repo: Repo, item: Item, mutation: Mutation): Promise<void> {
		this.#credential = undefined;
		const { repository, thread, current } = await this.#read(repo, item);
		if (
			current.author !== item.author ||
			current.title !== item.title ||
			current.updatedAt !== item.updatedAt ||
			current.head !== item.head ||
			current.checks !== item.checks ||
			current.mergeState !== item.mergeState ||
			current.review !== item.review ||
			current.draft !== item.draft
		)
			throw new Error(stale);
		const id = thread.id;
		if (mutation.kind === "reply" && mutation.body.trim()) {
			const result = await this.#graphql<{ addComment: { commentEdge: { node: { id: string } } } }>(
				"mutation Reply($id:ID!,$body:String!){addComment(input:{subjectId:$id,body:$body}){commentEdge{node{id}}}}",
				{ id, body: mutation.body },
			);
			if (!result.addComment?.commentEdge?.node?.id) throw new Error(invalid);
		} else if (
			mutation.kind === "close" &&
			current.kind === "issue" &&
			(repo.permission !== "READ" || sameLogin(current.author, this.#login))
		) {
			const result = await this.#graphql<{ closeIssue: { issue: { closed: boolean } } }>(
				"mutation Close($id:ID!){closeIssue(input:{issueId:$id}){issue{closed}}}",
				{ id },
			);
			if (!result.closeIssue?.issue?.closed) throw new Error(invalid);
		} else if (
			mutation.kind === "merge" &&
			current.kind === "pr" &&
			current.head &&
			!current.draft &&
			current.mergeState === "CLEAN" &&
			(!current.checks || current.checks === "SUCCESS") &&
			(!current.review || current.review === "APPROVED") &&
			["ADMIN", "MAINTAIN", "WRITE"].includes(repo.permission)
		) {
			// Use squash when available, otherwise a merge commit, then rebase. Never retry a write with a different method.
			const method = repository.squashMergeAllowed
				? "SQUASH"
				: repository.mergeCommitAllowed
					? "MERGE"
					: repository.rebaseMergeAllowed
						? "REBASE"
						: null;
			if (!method) throw new Error("No supported merge method is enabled.");
			const result = await this.#graphql<{ mergePullRequest: { pullRequest: { merged: boolean } } }>(
				"mutation Merge($id:ID!,$head:GitObjectID!,$method:PullRequestMergeMethod!){mergePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head,mergeMethod:$method}){pullRequest{merged}}}",
				{ id, head: current.head, method },
			);
			if (!result.mergePullRequest?.pullRequest?.merged) throw new Error(invalid);
		} else throw new Error("This GitHub operation is not available for the selected item.");
	}
}
