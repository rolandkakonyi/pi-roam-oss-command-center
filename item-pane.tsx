import { githubTags } from "@earendil-works/elanor-markdown/core";
import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, ButtonLink, IconButton, Input, TextArea } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	HistoryIcon,
	OpenInNewIcon,
	RefreshIcon,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import styles from "./inbox.module.css";
import mobile from "./item-pane.module.css";
import type { Detail, Item, Repo, WorkAction } from "./model.ts";
import type { Command, State } from "./state.ts";
import { authorship, canReadDraft, jobFor, workPlan } from "./triage.ts";

export const authorLabels = { mine: "Mine", external: "External", dependabot: "Dependabot" };

export function AuthorBadge({ item }: { item: Item }) {
	const group = authorship(item);
	return (
		<span className={styles.badge} data-author={group}>
			{authorLabels[group]}
		</span>
	);
}

export function Stamp({ at }: { at: string }) {
	const date = new Date(at);
	if (!Number.isFinite(date.getTime())) return null;
	const today = date.toDateString() === new Date().toDateString();
	return (
		<time dateTime={at} title={date.toLocaleString()}>
			{today
				? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
				: date.toLocaleDateString(undefined, {
						day: "numeric",
						month: "short",
						year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
					})}
		</time>
	);
}

export const workNames: Record<WorkAction, string> = {
	investigate: "Investigate",
	plan: "Propose a fix",
	implement: "Implement",
	review: "Review",
	draft: "Draft reply",
	fix: "Fix PR",
};

export function Snooze({
	keys,
	send,
	busy,
	snoozed,
}: {
	keys: string[];
	send: (cmd: Command) => Promise<void>;
	busy: boolean;
	snoozed: boolean;
}) {
	const later = (hours: number) =>
		send({ op: "snooze", keys, until: hours ? new Date(Date.now() + hours * 3600000).toISOString() : "" });
	return (
		<div className={styles.actions}>
			{snoozed ? (
				<Button hierarchy="secondary" disabled={busy} onClick={() => later(0)}>
					Wake now
				</Button>
			) : (
				<>
					<span className={styles.meta}>
						<HistoryIcon /> Snooze
					</span>
					{(
						[
							["1 hour", 1],
							["1 day", 24],
							["1 week", 168],
						] as const
					).map(([label, hours]) => (
						<Button key={hours} hierarchy="tertiary" disabled={busy} onClick={() => later(hours)}>
							{label}
						</Button>
					))}
				</>
			)}
		</div>
	);
}

function DiscussionText({ text }: { text: string }) {
	return <Markdown text={text} breaks allowedTags={githubTags} components={imageLinks} />;
}

function revision(item: Item) {
	return `${item.updatedAt}:${item.head}`;
}

type Reply = { text: string; revision: string };
type Update = (draft: Reply | undefined) => Reply | undefined;
const Drafts = createContext<{
	byItem: ReadonlyMap<string, Reply>;
	update: (key: string, change: Update) => void;
} | null>(null);

export function ReplyDrafts({ children }: { children: ReactNode }) {
	const [byItem, setDrafts] = useState(() => new Map<string, Reply>());
	function update(key: string, change: Update) {
		setDrafts((previous) => {
			const draft = change(previous.get(key));
			const next = new Map(previous);
			if (draft) next.set(key, draft);
			else next.delete(key);
			return next;
		});
	}
	return <Drafts value={{ byItem, update }}>{children}</Drafts>;
}

export function useReplyDrafts() {
	const drafts = useContext(Drafts);
	if (!drafts) throw new Error("Missing reply drafts provider");
	return drafts;
}

function useConversation(item: Item, state: State, detail: ItemPaneProps["detail"]) {
	const [result, setResult] = useState<{ sync: string; requested: string; data?: Detail; failure?: string }>();
	const { lastSync, completed } = state;
	// The RPC and the fresh snapshot can arrive in either order. Both revisions belong to this one read.
	const current =
		result?.sync === lastSync &&
		(result.requested === revision(item) || (result.data && revision(result.data.item) === revision(item)));

	const load = useEffectEvent((sync: string) => {
		const requested = revision(item);
		let active = true;
		detail(item.key).then(
			(data) => {
				if (active) setResult({ sync, requested, data });
			},
			(e) => {
				if (active) setResult({ sync, requested, failure: e instanceof Error ? e.message : String(e) });
			},
		);
		return () => {
			active = false;
		};
	});
	useEffect(() => {
		// A newer snapshot can supersede an in-flight read without changing lastSync.
		if (completed || (result && current)) return;
		return load(lastSync);
	}, [completed, result, current, lastSync]);
	return {
		data: current ? result.data : undefined,
		failure: current ? result.failure : undefined,
		retry: () => setResult(undefined),
	};
}

function Conversation({ data, failure, retry }: ReturnType<typeof useConversation>) {
	if (failure)
		return (
			<div role="alert" className={styles.error}>
				Couldn’t load the conversation. {failure}{" "}
				<Button hierarchy="secondary" iconStart={<RefreshIcon />} onClick={retry}>
					Retry
				</Button>
			</div>
		);
	if (!data) return <output className={styles.muted}>Loading conversation…</output>;
	const { item } = data;
	return (
		<div className={styles.stack} data-selectable="">
			{data.truncated && (
				<p className={styles.note}>
					Showing a partial preview. Open GitHub for the complete discussion and changes.
				</p>
			)}
			{item.kind === "pr" && data.status === "OPEN" && (
				<div className={mobile.changes}>
					<details className={styles.fold}>
						<summary>Checks · {data.checks.length}</summary>
						{data.checks.length ? (
							<ul>
								{data.checks.map((check) => (
									<li key={check}>{check}</li>
								))}
							</ul>
						) : (
							<p>No check results reported.</p>
						)}
					</details>
					<details className={styles.fold}>
						<summary>
							Diff
							{data.stats && (
								<span className={styles.stats}>
									<span className={styles.additions}>+{data.stats.additions}</span>{" "}
									<span className={styles.deletions}>−{data.stats.deletions}</span> ({data.stats.changedFiles}{" "}
									{data.stats.changedFiles === 1 ? "file" : "files"})
								</span>
							)}
						</summary>
						{data.diff ? (
							<pre className={styles.diff}>{data.diff}</pre>
						) : (
							<p>No patch available here. Open GitHub to inspect the changes.</p>
						)}
					</details>
				</div>
			)}
			<h3>Conversation</h3>
			<div className={styles.copy}>
				<div className={styles.meta}>
					@{item.author} · <Stamp at={item.createdAt} />
				</div>
				{data.body ? <DiscussionText text={data.body} /> : <p>No description.</p>}
			</div>
			{data.comments.map((comment) => (
				<div key={comment.url} className={styles.copy}>
					<div className={styles.meta}>
						<a href={comment.url} target="_blank" rel="noreferrer">
							@{comment.author}
						</a>{" "}
						· <Stamp at={comment.createdAt} />
					</div>
					<DiscussionText text={comment.body} />
				</div>
			))}
		</div>
	);
}

type ItemPaneProps = {
	item: Item;
	repo: Repo;
	state: State;
	busy: boolean;
	send: (cmd: Command) => Promise<void>;
	detail: (key: string) => Promise<Detail>;
	readDraft: (key: string) => Promise<string>;
	openSession: (id: string) => void;
	close: () => void;
	select: (key: string) => void;
};

export function ItemPane({
	item,
	repo,
	state,
	busy,
	send,
	detail,
	readDraft,
	openSession,
	close,
	select,
}: ItemPaneProps) {
	const [checkout, setCheckout] = useState("");
	const [fresh, setFresh] = useState(false);
	const narrow = useNarrowViewport();
	const [panel, setPanel] = useState<"reply" | "more" | null>(null);
	const drafts = useReplyDrafts();
	const draft = drafts.byItem.get(item.key);
	const reply = draft?.text ?? "";
	const conversation = useConversation(item, state, detail);
	const completed = state.completed?.status;
	const composer = useRef<HTMLDetailsElement>(null);
	const [loading, setLoading] = useState(false);
	const [draftError, setDraftError] = useState("");
	const { key } = item;
	const pr = item.kind === "pr";
	const linked = state.items.filter(
		(other) =>
			other.repoId === item.repoId && (item.linked.includes(other.number) || other.linked.includes(item.number)),
	);
	const job = jobFor(state, item);
	const { blocked } = workPlan(state, item, fresh);
	const requiresApproval =
		item.external || item.dependabot || repo.owner.toLowerCase() !== state.login.toLowerCase() || !!checkout.trim();
	const primary = pr ? "review" : "investigate";
	const secondary: WorkAction[] = pr ? ["fix", "draft"] : ["plan", "implement", "draft"];
	const until = state.snoozes[key];
	const snoozed = Date.parse(until) > Date.now();
	const queued = state.queue.some((entry) => entry.key === key);
	const locked =
		busy ||
		repo.archived ||
		!!state.proposal ||
		!conversation.data ||
		conversation.data.status !== "OPEN" ||
		revision(conversation.data.item) !== revision(item);
	const canWrite = ["ADMIN", "MAINTAIN", "WRITE"].includes(repo.permission);
	async function insertDraft() {
		setLoading(true);
		setDraftError("");
		try {
			const body = await readDraft(key);
			drafts.update(key, (current) => current ?? { text: body, revision: revision(item) });
			if (narrow) setPanel("reply");
			if (composer.current) {
				composer.current.open = true;
				composer.current.querySelector("textarea")?.focus();
			}
		} catch (error) {
			setDraftError(error instanceof Error ? error.message : String(error));
		} finally {
			setLoading(false);
		}
	}
	function work(action: WorkAction) {
		return send({
			op: "work",
			key,
			action,
			...(fresh && job ? { fresh: true } : {}),
			...(checkout.trim() ? { checkout: checkout.trim() } : {}),
		});
	}

	const docked = narrow && !completed && !repo.archived;
	const session = job && (
		<div className={styles.actions}>
			<Button hierarchy="secondary" onClick={() => openSession(job.session)}>
				Open work session
			</Button>
			<span className={styles.meta}>
				{workNames[job.action]} · {job.status}
			</span>
			{!completed && !repo.archived && canReadDraft(job, item) && (
				<Button hierarchy="secondary" disabled={locked || loading || !!reply} onClick={insertDraft}>
					{loading ? "Loading draft…" : "Use agent draft"}
				</Button>
			)}
			{draftError && (
				<span role="alert" className={styles.error}>
					{draftError}
				</span>
			)}
		</div>
	);
	const notice = queued
		? "Queued for batch review."
		: (blocked ??
			(requiresApproval && "Preview only. You’ll be asked to approve before a local work session can run code."));
	function workButton(action: WorkAction) {
		return (
			<Button
				hierarchy={action === primary ? "primary" : "secondary"}
				key={action}
				disabled={locked || !!blocked || job?.status === "working"}
				onClick={() => work(action)}
			>
				{workNames[action]}
			</Button>
		);
	}
	const options = !queued && (
		<>
			<div className={styles.actions}>
				{!docked && workButton(primary)}
				{secondary.map(workButton)}
			</div>
			<details className={styles.fold}>
				<summary>Session options</summary>
				{job && (
					<label className={styles.fresh}>
						<input type="checkbox" checked={fresh} onChange={(event) => setFresh(event.currentTarget.checked)} />
						Start a new work session instead of resuming
					</label>
				)}
				<label htmlFor="oss-checkout">
					Local checkout (optional)
					<Input
						id="oss-checkout"
						value={checkout}
						onValueChange={setCheckout}
						placeholder="Absolute path to a repository"
					/>
				</label>
			</details>
		</>
	);
	const resolve = pr ? (
		<Button
			hierarchy="secondary"
			disabled={locked || !canWrite || item.draft}
			onClick={() => send({ op: "publish", key, mutation: { kind: "merge" } })}
		>
			Review merge
		</Button>
	) : (
		<Button
			hierarchy="secondary"
			semantic="negative"
			disabled={locked}
			onClick={() => send({ op: "publish", key, mutation: { kind: "close" } })}
		>
			Review closure
		</Button>
	);
	const editor = (
		<div className={styles.stack}>
			<TextArea
				rows={narrow ? 3 : 4}
				autoFocus={narrow}
				aria-label="Public reply"
				placeholder="Write a public reply…"
				value={reply}
				onValueChange={(text) =>
					drafts.update(key, (current) =>
						text ? { text, revision: current?.revision ?? revision(item) } : undefined,
					)
				}
			/>
			{draft && draft.revision !== revision(item) && (
				<p className={styles.note}>
					This item changed since you started your reply. Review the latest discussion before posting.
				</p>
			)}
			<div className={styles.actions}>
				<Button
					hierarchy="secondary"
					disabled={locked || !reply.trim()}
					onClick={() => send({ op: "publish", key, mutation: { kind: "reply", body: reply } })}
				>
					Preview reply
				</Button>
				{!docked && resolve}
			</div>
		</div>
	);
	const snooze = !completed && (
		<>
			{snoozed && <div className={styles.meta}>Snoozed until {new Date(until).toLocaleString()}</div>}
			<Snooze keys={[key]} send={send} busy={busy} snoozed={snoozed} />
		</>
	);
	return (
		<section className={narrow ? `${styles.detail} ${mobile.pane}` : styles.detail} aria-label="Item details">
			<div className={styles.tools}>
				<IconButton aria-label="Back to list" onClick={close}>
					<ArrowBackIcon />
				</IconButton>
				<span className={styles.meta}>
					<a href={item.url} target="_blank" rel="noreferrer">
						{repo.owner}/{repo.name} #{item.number}
					</a>
					<AuthorBadge item={item} />
				</span>
				<ButtonLink
					hierarchy="tertiary"
					target="_blank"
					rel="noreferrer"
					href={item.url}
					iconEnd={<OpenInNewIcon />}
				>
					GitHub
				</ButtonLink>
			</div>
			<div className={`${styles.stack} ${mobile.content}`}>
				<h2 className={styles.copy}>{item.title}</h2>
				{completed && (
					<output className={styles.note}>
						{completed === "MERGED"
							? "This pull request was merged."
							: pr
								? "This pull request was closed."
								: "This issue was closed."}{" "}
						It’s no longer in the inbox.
					</output>
				)}
				{pr && !completed && (
					<div className={styles.meta}>
						<span>
							{item.draft ? "Draft · " : ""}Merge: {item.mergeState || "Unknown"}
						</span>
						<span>Review: {item.review || "None"}</span>
						<span>Checks: {item.checks || "Not reported"}</span>
					</div>
				)}
				{item.labels.length > 0 && (
					<div className={styles.actions}>
						{item.labels.map((label) => (
							<span className={styles.badge} key={label}>
								{label}
							</span>
						))}
					</div>
				)}
				{linked.length > 0 && (
					<div className={styles.actions}>
						Linked{" "}
						{linked.map((other) => (
							<Button
								key={other.key}
								hierarchy="secondary"
								onClick={() => select(other.key)}
								title={other.title}
							>
								#{other.number}
							</Button>
						))}
					</div>
				)}
				{!docked && session}
				{completed ? (
					reply && (
						<label htmlFor="oss-unsent">
							Unsent reply · Copy your text before leaving this item.
							<TextArea id="oss-unsent" aria-label="Unsent reply" value={reply} readOnly rows={4} />
						</label>
					)
				) : repo.archived ? (
					<p className={styles.note}>This repository is archived.</p>
				) : (
					!docked && (
						<>
							{notice && <p className={styles.note}>{notice}</p>}
							{options}
							<details ref={composer} className={styles.fold}>
								<summary>Reply or {pr ? "merge" : "close"} on GitHub</summary>
								{editor}
							</details>
						</>
					)
				)}
				{!docked && snooze}
				{!completed && <Conversation {...conversation} />}
			</div>
			{docked && (
				<footer className={mobile.dock}>
					<div className={mobile.panel}>
						{panel === "reply" && editor}
						{panel === "more" && (
							<>
								{session}
								{options}
								{resolve}
								{snooze}
							</>
						)}
					</div>
					{notice && <p className={styles.meta}>{notice}</p>}
					<div className={mobile.bar}>
						{!queued && workButton(primary)}
						<Button
							hierarchy="secondary"
							aria-expanded={panel === "reply"}
							onClick={() => setPanel(panel === "reply" ? null : "reply")}
						>
							Reply
						</Button>
						<Button
							hierarchy="secondary"
							aria-expanded={panel === "more"}
							onClick={() => setPanel(panel === "more" ? null : "more")}
						>
							More
						</Button>
					</div>
				</footer>
			)}
		</section>
	);
}
