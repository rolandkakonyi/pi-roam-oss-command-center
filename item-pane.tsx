import { githubTags } from "@earendil-works/elanor-markdown/core";
import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, ButtonLink, IconButton, Input, TextArea } from "@earendil-works/elanor-react";
import { ArrowBackIcon, HistoryIcon, OpenInNewIcon, RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./inbox.module.css";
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

function Conversation({ item, detail }: { item: Item; detail: (key: string) => Promise<Detail> }) {
	const [data, setData] = useState<Detail>();
	const [failure, setFailure] = useState("");
	const [request, retry] = useState(() => ({ load: detail, key: item.key }));
	useEffect(() => {
		let active = true;
		setFailure("");
		request.load(request.key).then(
			(value) => {
				if (active) setData(value);
			},
			(e) => {
				if (active) setFailure(e instanceof Error ? e.message : String(e));
			},
		);
		return () => {
			active = false;
		};
	}, [request]);
	if (failure)
		return (
			<div role="alert" className={styles.error}>
				Couldn’t load the conversation. {failure}{" "}
				<Button
					hierarchy="secondary"
					iconStart={<RefreshIcon />}
					onClick={() => retry({ load: detail, key: item.key })}
				>
					Retry
				</Button>
			</div>
		);
	if (!data) return <output className={styles.muted}>Loading conversation…</output>;
	return (
		<div className={styles.stack} data-selectable="">
			{data.truncated && (
				<p className={styles.note}>
					Showing a partial preview. Open GitHub for the complete discussion and changes.
				</p>
			)}
			{item.kind === "pr" && (
				<>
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
				</>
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
	const [reply, setReply] = useState("");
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
	const actions: WorkAction[] = pr ? ["review", "fix", "draft"] : ["investigate", "plan", "implement", "draft"];
	const until = state.snoozes[key];
	const snoozed = Date.parse(until) > Date.now();
	const queued = state.queue.some((entry) => entry.key === key);
	const locked = busy || repo.archived || !!state.proposal;
	const canWrite = ["ADMIN", "MAINTAIN", "WRITE"].includes(repo.permission);
	async function insertDraft() {
		setLoading(true);
		setDraftError("");
		try {
			const body = await readDraft(key);
			setReply((text) => text || body);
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
	return (
		<section className={styles.detail} aria-label="Item details">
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
			<div className={styles.stack}>
				<h2 className={styles.copy}>{item.title}</h2>
				{pr && (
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
				{job && (
					<div className={styles.actions}>
						<Button hierarchy="secondary" onClick={() => openSession(job.session)}>
							Open work session
						</Button>
						<span className={styles.meta}>
							{workNames[job.action]} · {job.status}
						</span>
						{!repo.archived && canReadDraft(job, item) && (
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
				)}
				{repo.archived ? (
					<p className={styles.note}>This repository is archived.</p>
				) : (
					<>
						{queued ? (
							<p className={styles.note}>Queued for batch review.</p>
						) : (
							<>
								{blocked ? (
									<p className={styles.note}>{blocked}</p>
								) : (
									requiresApproval && (
										<p className={styles.note}>
											Preview only. You’ll be asked to approve before a local work session can run code.
										</p>
									)
								)}
								<div className={styles.actions}>
									{actions.map((action, index) => (
										<Button
											hierarchy={index === 0 ? "primary" : "secondary"}
											key={action}
											disabled={locked || !!blocked || job?.status === "working"}
											onClick={() => work(action)}
										>
											{workNames[action]}
										</Button>
									))}
								</div>
								<details className={styles.fold}>
									<summary>Session options</summary>
									{job && (
										<label className={styles.fresh}>
											<input
												type="checkbox"
												checked={fresh}
												onChange={(event) => setFresh(event.currentTarget.checked)}
											/>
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
						)}
						<details ref={composer} className={styles.fold}>
							<summary>Reply or {pr ? "merge" : "close"} on GitHub</summary>
							<div className={styles.stack}>
								<TextArea
									rows={4}
									aria-label="Public reply"
									placeholder="Write a public reply…"
									value={reply}
									onChange={(event) => setReply(event.currentTarget.value)}
								/>
								<div className={styles.actions}>
									<Button
										hierarchy="secondary"
										disabled={locked || !reply.trim()}
										onClick={() => send({ op: "publish", key, mutation: { kind: "reply", body: reply } })}
									>
										Preview reply
									</Button>
									{pr ? (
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
									)}
								</div>
							</div>
						</details>
					</>
				)}
				{snoozed && <div className={styles.meta}>Snoozed until {new Date(until).toLocaleString()}</div>}
				<Snooze keys={[key]} send={send} busy={busy} snoozed={snoozed} />
				<Conversation key={`${item.updatedAt}:${item.head}:${state.lastSync}`} item={item} detail={detail} />
			</div>
		</section>
	);
}
