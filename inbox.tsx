import { Button, Checkbox, Dropdown, EmptyState, IconButton, Input, Menu, Notice } from "@earendil-works/elanor-react";
import {
	ArchiveIcon,
	ArrowBackIcon,
	CallSplitIcon,
	ChatBubbleIcon,
	CheckIcon,
	CloseIcon,
	FolderIcon,
	ForumIcon,
	InboxIcon,
	MonitoringIcon,
	MoreHorizIcon,
	OpenInFullIcon,
	RefreshIcon,
	SearchField,
	SettingsIcon,
	SheetFrame,
	SmartToyIcon,
	TaskAltIcon,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { PendingReview } from "./approval.tsx";
import styles from "./inbox.module.css";
import {
	AuthorBadge,
	authorLabels,
	ItemPane,
	ReplyDrafts,
	Snooze,
	Stamp,
	useReplyDrafts,
	workNames,
} from "./item-pane.tsx";
import type { Detail, Repo } from "./model.ts";
import { inclusion, repoName } from "./rules.ts";
import { Settings } from "./settings.tsx";
import { active, type Command, type Lane, type Section, type State, sessionCapacity, type View } from "./state.ts";
import { authorship, classify, growth, jobFor, openCounts } from "./triage.ts";

type InboxProps = {
	requestedReview?: string;
	state: State;
	send: (cmd: Command, onApplied?: () => void) => Promise<void>;
	detail: (key: string) => Promise<Detail>;
	readDraft: (key: string) => Promise<string>;
	panel: ReactNode;
	openSession: (id: string) => void;
	busy: boolean;
	error: string;
};
type Go = (next: Partial<View>) => void;
type AreaProps = InboxProps & { go: Go; repos: Repo[]; filter: string };

const sections = {
	inbox: ["Inbox", InboxIcon],
	repositories: ["Repositories", FolderIcon],
	work: ["Work", TaskAltIcon],
	dependabot: ["Dependabot", ArchiveIcon],
	trending: ["Trending", MonitoringIcon],
	notifications: ["Notifications", ForumIcon],
	settings: ["Settings", SettingsIcon],
} as const;
const lanes: Record<Lane, string> = {
	attention: "Needs you",
	ready: "Ready to merge",
	working: "Agent working",
	waiting: "Waiting",
	backlog: "Backlog",
	snoozed: "Snoozed",
	other: "Other activity",
};
const matches = (search: string, ...fields: string[]) =>
	fields.join(" ").toLowerCase().includes(search.trim().toLowerCase());

function Blank({ title, children }: { title: string; children?: ReactNode }) {
	return (
		<EmptyState.Root className={styles.empty}>
			<EmptyState.Body>
				<EmptyState.Copy>
					<EmptyState.Title level={2}>{title}</EmptyState.Title>
					{children && <EmptyState.Description>{children}</EmptyState.Description>}
				</EmptyState.Copy>
			</EmptyState.Body>
		</EmptyState.Root>
	);
}

function Connect({ state, busy, error, send }: InboxProps) {
	const [login, setLogin] = useState("");
	const account = state.login || login.trim();
	return (
		<main className={styles.welcome}>
			<form
				className={styles.intro}
				onSubmit={(event) => {
					event.preventDefault();
					if (!busy) void send(account ? { op: "connect", login: account } : { op: "connect" });
				}}
			>
				<span className={styles.brand}>
					<InboxIcon /> OSS Command Center
				</span>
				<h1>{state.suspended ? "Restore GitHub access" : "Your open source inbox"}</h1>
				<p>
					{state.suspended
						? `Sync and GitHub actions are paused. Sign in to GitHub CLI as @${account}, then reconnect to resume.`
						: "Connect GitHub, choose which public repositories to follow and triage contributions with your dashboard assistant."}
				</p>
				<div className={styles.stack}>
					{!state.suspended && (
						<label htmlFor="oss-login">
							GitHub username (optional)
							<Input
								id="oss-login"
								value={login}
								onValueChange={setLogin}
								placeholder="Use the active GitHub CLI account"
								autoCapitalize="none"
								autoCorrect="off"
								disabled={busy}
							/>
						</label>
					)}
					<Button type="submit" hierarchy="primary" pending={busy}>
						{busy ? "Connecting…" : state.suspended ? `Reconnect @${account}` : "Connect GitHub"}
					</Button>
					{(error || state.error) && (
						<div role="alert" className={styles.error}>
							{error || state.error}
						</div>
					)}
					<p className={styles.muted}>
						Uses GitHub CLI on the Pi Roam server. Run <code>gh auth login</code> there first. Never enter a token
						here.
					</p>
				</div>
			</form>
		</main>
	);
}

function AssistantHeader({ state, busy, send, openSession, back }: InboxProps & { back: () => void }) {
	return (
		<div className={styles.phoneHead}>
			<Button aria-label="Back to dashboard" hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={back}>
				Dashboard
			</Button>
			<strong>Assistant</strong>
			<Menu.Root>
				<Menu.Trigger render={<IconButton hierarchy="tertiary" aria-label="Assistant options" />}>
					<MoreHorizIcon />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end">
						<Menu.Popup>
							<Menu.Item
								className={styles.menuItem}
								disabled={busy || !!state.proposal}
								onClick={() => send({ op: "session" })}
							>
								{state.dashboardSession ? "New session" : "Start session"}
							</Menu.Item>
							{state.dashboardSession && (
								<Menu.Item className={styles.menuItem} onClick={() => openSession(state.dashboardSession)}>
									Open in Coding
								</Menu.Item>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</div>
	);
}

function Picker<T extends string>({
	name,
	choices,
	id,
	select,
}: {
	name: string;
	choices: { value: T; label: string }[];
	id: T;
	select: (value: T) => void;
}) {
	return (
		<Dropdown.Root<T>
			items={choices}
			value={id}
			onValueChange={(value) => {
				if (value !== null) select(value);
			}}
		>
			<Dropdown.Trigger aria-label={name} className={styles.scope}>
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{choices.map(({ value, label }) => (
								<Dropdown.Item key={value} value={value} className={styles.option}>
									<Dropdown.ItemIndicator />
									<Dropdown.ItemText>{label}</Dropdown.ItemText>
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

function Filters({ view, go, repos, narrow }: { view: View; go: Go; repos: Repo[]; narrow: boolean }) {
	const sheet = useSheet();
	const { authorship = "all", repoId, section } = view;
	const repo = repos.find((r) => r.id === repoId);
	const pickers = (
		<>
			{section === "inbox" && (
				<Picker<NonNullable<View["authorship"]>>
					name="Filter by author"
					choices={[
						{ value: "all", label: "All authors" },
						{ value: "external", label: authorLabels.external },
						{ value: "mine", label: authorLabels.mine },
					]}
					id={authorship}
					select={(authorship) => go({ authorship, selected: [] })}
				/>
			)}
			<Picker
				name="Filter by repository"
				choices={[
					{ value: "", label: "All repositories" },
					...repos.map((repo) => ({ value: repo.id, label: repoName(repo) })),
				]}
				id={repoId}
				select={(repoId) => go({ repoId, selected: [] })}
			/>
		</>
	);
	if (!narrow) return pickers;
	return (
		<>
			<Button hierarchy="secondary" onClick={() => sheet.open("filters")}>
				Filters
			</Button>
			{section === "inbox" && authorship !== "all" && (
				<Button
					className={styles.chip}
					iconEnd={<CloseIcon />}
					aria-label="Remove author filter"
					onClick={() => go({ authorship: "all", selected: [] })}
				>
					{authorLabels[authorship]}
				</Button>
			)}
			{repoId && (
				<Button
					className={styles.chip}
					iconEnd={<CloseIcon />}
					aria-label="Remove repository filter"
					onClick={() => go({ repoId: "", selected: [] })}
				>
					<span>{repo ? repoName(repo) : repoId}</span>
				</Button>
			)}
			{sheet.isOpen("filters") && (
				<SheetFrame title="Filters" onClose={sheet.close}>
					<div className={styles.filters}>
						{pickers}
						<Button onClick={sheet.close}>Done</Button>
					</div>
				</SheetFrame>
			)}
		</>
	);
}

function ItemList(props: AreaProps) {
	const { state, send, detail, busy, openSession, go, repos, filter } = props;
	const { selected, repoId, section, authorship: scope = "all" } = state.view;
	const bot = section === "dependabot";
	const narrow = useNarrowViewport();
	const [picking, setPicking] = useState(false);
	const selecting = !narrow || picking;
	const byId = new Map(repos.map((repo) => [repo.id, repo]));
	const list = state.items
		.flatMap((item) => {
			const repo = byId.get(item.repoId);
			if (!repo || (repoId && repo.id !== repoId)) return [];
			if (!bot && scope !== "all" && authorship(item) !== scope) return [];
			const { lane, reason } = classify(state, item);
			if (bot ? !item.dependabot : item.dependabot && lane !== "attention") return [];
			if (
				!matches(
					filter,
					repoName(repo),
					`#${item.number}`,
					item.title,
					`@${item.author}`,
					item.kind,
					...item.labels,
					reason,
					lanes[lane],
				)
			)
				return [];
			return [{ item, repo, lane, reason }];
		})
		.sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));
	const focus = state.completed?.item ?? state.items.find((i) => i.key === selected[0]);
	const current = focus && byId.get(focus.repoId);
	const visible = list.map((row) => row.item.key);
	const selection = visible.filter((key) => selected.includes(key));
	const groups = Map.groupBy(list, (row) => row.lane);
	const select = (key: string) => {
		setPicking(false);
		go({ selected: key ? [key] : [] });
	};
	const toggle = (key: string, value: boolean) => {
		setPicking(true);
		go({ selected: value ? [...(state.completed ? [] : selected), key] : selected.filter((k) => k !== key) });
	};
	const tracked = !!repos.length;
	const filtered = !!filter || !!repoId || scope !== "all";
	const all = visible.length === selection.length;
	const candidates = selection.length ? selection : visible;
	const unavailable = new Set([...state.queue.map((q) => q.key), ...state.jobs.filter(active).map((job) => job.key)]);
	const review = candidates.filter((key) => !unavailable.has(key));
	return (
		<div className={styles.split} data-detail={!!current && !picking}>
			<div className={styles.list}>
				{visible.length > 0 && (
					<div className={styles.bulk}>
						{selecting && (
							<Checkbox.Root
								aria-label="Select all matching items"
								checked={all}
								indeterminate={!all && selection.length > 0}
								onCheckedChange={(value) => {
									setPicking(true);
									go({ selected: value ? visible : [] });
								}}
							>
								<Checkbox.Indicator />
							</Checkbox.Root>
						)}
						<span className={styles.muted}>
							{selection.length ? `${selection.length} selected` : `${visible.length} open`}
						</span>
						{narrow ? (
							<Button hierarchy="tertiary" onClick={() => (picking ? select("") : setPicking(true))}>
								{picking ? "Done" : "Select"}
							</Button>
						) : (
							selection.length > 0 && (
								<Button hierarchy="tertiary" onClick={() => select("")}>
									Clear
								</Button>
							)
						)}
						{bot && (
							<Button
								hierarchy="primary"
								disabled={busy || !!state.proposal || !review.length}
								onClick={() => send({ op: "batch", keys: review })}
							>
								Review{" "}
								{review.length !== candidates.length ? "available" : selection.length ? "selected" : "all"} (
								{review.length})
							</Button>
						)}
						{selection.length > 1 && (
							<Snooze
								send={send}
								keys={selection}
								busy={busy}
								snoozed={selection.every((key) => Date.parse(state.snoozes[key]) > Date.now())}
							/>
						)}
					</div>
				)}
				{!tracked && (
					<div className={styles.setup}>
						<span className={styles.brand}>
							<FolderIcon /> {state.repos.length} public{" "}
							{state.repos.length === 1 ? "repository" : "repositories"} found
						</span>
						<h2>Choose what to follow</h2>
						<p>
							Tell your dashboard assistant which projects you maintain, or build rules in Settings. You’ll
							review the matches before monitoring starts.
						</p>
						<blockquote>
							“Include my non-fork repositories with at least one star. Skip archived projects.”
						</blockquote>
						<Button hierarchy="primary" onClick={() => go({ section: "settings" })}>
							Set up rules
						</Button>
					</div>
				)}
				{tracked && !visible.length && (
					<Blank title={filtered ? "No matches" : bot ? "No Dependabot updates" : "Nothing in your inbox"}>
						{filtered
							? "Try another author, repository or search term."
							: bot
								? "Open dependency updates will appear here."
								: "Issues and pull requests from monitored projects appear here. Dependabot updates have a separate queue."}
					</Blank>
				)}
				{(Object.keys(lanes) as Lane[]).map((lane) => {
					const rows = groups.get(lane);
					if (!rows) return null;
					const expand =
						!!filter ||
						scope !== "all" ||
						bot ||
						!["backlog", "snoozed", "other"].includes(lane) ||
						rows.some(({ item }) => selected.includes(item.key));
					return (
						<details key={lane} className={styles.group} open={expand} data-lane={lane}>
							<summary>
								{bot && lane === "other" ? "Dependency updates" : lanes[lane]} <span>{rows.length}</span>
							</summary>
							{rows.map(({ item, repo, reason }) => {
								const checked = selected.includes(item.key);
								const Icon = item.kind === "pr" ? CallSplitIcon : ChatBubbleIcon;
								const job = jobFor(state, item);
								return (
									<div className={styles.row} key={item.key} data-picked={checked}>
										{selecting && (
											<Checkbox.Root
												checked={checked}
												aria-label={`Select ${repoName(repo)} #${item.number}`}
												onCheckedChange={(value) => toggle(item.key, value)}
											>
												<Checkbox.Indicator />
											</Checkbox.Root>
										)}
										<button
											className={styles.story}
											type="button"
											aria-current={selected[0] === item.key ? "true" : undefined}
											onClick={() => (narrow && picking ? toggle(item.key, !checked) : select(item.key))}
										>
											<span className={styles.meta}>
												<Icon />
												{repoName(repo)} #{item.number} · {item.draft ? "Draft " : ""}
												{item.kind === "pr" ? "PR" : "Issue"}
												<AuthorBadge item={item} />
												{!narrow && <Stamp at={item.updatedAt} />}
											</span>
											<strong>{item.title}</strong>
											<span className={styles.meta}>
												@{item.author} ·{" "}
												{state.queue.some((entry) => entry.key === item.key) ? "Queued for review" : reason}
												{job && lane !== "working" && <span className={styles.badge}>{job.status}</span>}
											</span>
										</button>
									</div>
								);
							})}
						</details>
					);
				})}
			</div>
			{focus && current && !(narrow && picking) && (
				<ItemPane
					key={focus.key}
					repo={current}
					item={focus}
					state={state}
					send={send}
					detail={detail}
					readDraft={props.readDraft}
					busy={busy}
					openSession={openSession}
					close={() => select("")}
					select={select}
				/>
			)}
		</div>
	);
}

function openLabel(issues: number, prs: number) {
	return `${issues} ${issues === 1 ? "issue" : "issues"} · ${prs} ${prs === 1 ? "PR" : "PRs"}`;
}

function Repositories({ state, filter, go, repos }: AreaProps) {
	const trending = state.view.section === "trending";
	const items = Map.groupBy(state.items, (item) => item.repoId);
	const rows = (trending ? repos : state.repos)
		.map((repo) => ({ repo, ...inclusion(state.rules, repo), change: growth(state, repo) }))
		.filter(({ repo, reasons, included }) =>
			matches(
				filter,
				repoName(repo),
				repo.language,
				...repo.topics,
				included ? "monitored" : "excluded",
				...reasons,
			),
		);
	rows.sort((a, b) =>
		trending
			? (b.change ?? -Infinity) - (a.change ?? -Infinity) || b.repo.stars - a.repo.stars
			: Number(b.pending) - Number(a.pending) ||
				Number(b.included) - Number(a.included) ||
				repoName(a.repo).localeCompare(repoName(b.repo)),
	);
	return (
		<div className={styles.scroll}>
			<div className={styles.tools}>
				<p className={styles.muted}>
					{trending
						? "Stars: seven-day change (— if no baseline). Issues and PRs: currently open."
						: `${repos.length} monitored · ${state.repos.length} public`}
				</p>
				{!trending && (
					<Button hierarchy="secondary" onClick={() => go({ section: "settings" })}>
						Edit rules
					</Button>
				)}
			</div>
			{!rows.length && <Blank title={filter ? "No matches" : "No repositories yet"} />}
			{rows.map(({ repo, reasons, included, pending, change }) => {
				const counts = openCounts(items.get(repo.id) ?? []);
				const { mine, external, dependabot } = counts;
				return (
					<article className={styles.entry} key={repo.id}>
						<div className={styles.tools}>
							<h3>
								<a href={`https://github.com/${repoName(repo)}`} target="_blank" rel="noreferrer">
									{repoName(repo)}
								</a>
							</h3>
							{trending ? (
								<strong data-gain={!!change && change > 0}>
									{change === null ? "—" : `${change > 0 ? "+" : ""}${change}`}
								</strong>
							) : (
								<span className={styles.badge}>
									{pending ? "Pending removal" : included ? "Monitoring" : "Excluded"}
								</span>
							)}
						</div>
						<div className={styles.meta}>
							<span>★ {repo.stars.toLocaleString()}</span>
							{repo.language && <span>{repo.language}</span>}
							<span>{repo.permission.toLowerCase()}</span>
							{repo.archived && <span>Archived</span>}
							<span>
								Updated <Stamp at={repo.updatedAt} />
							</span>
						</div>
						{!trending && (
							<details className={styles.fold}>
								<summary>Why {included ? "included" : "excluded"}?</summary>
								<ul>
									{reasons.map((reason) => (
										<li key={reason}>{reason}</li>
									))}
								</ul>
							</details>
						)}
						{included && (
							<div className={styles.actions}>
								{trending ? (
									(["external", "mine"] as const).map((group) => (
										<Button
											key={group}
											hierarchy="secondary"
											onClick={() => go({ section: "inbox", repoId: repo.id, authorship: group })}
										>
											{authorLabels[group]} · {openLabel(counts[group].issue, counts[group].pr)}
										</Button>
									))
								) : (
									<Button hierarchy="secondary" onClick={() => go({ section: "inbox", repoId: repo.id })}>
										{openLabel(mine.issue + external.issue, mine.pr + external.pr)}
									</Button>
								)}
								{dependabot > 0 && (
									<Button hierarchy="tertiary" onClick={() => go({ section: "dependabot", repoId: repo.id })}>
										{dependabot} Dependabot
									</Button>
								)}
							</div>
						)}
					</article>
				);
			})}
		</div>
	);
}

function Work({ state, filter, go, openSession, send, busy }: AreaProps) {
	const { used, limit } = sessionCapacity(state);
	const byKey = new Map(state.items.map((item) => [item.key, item]));
	const repoNames = new Map(state.repos.map((repo) => [repo.id, repoName(repo)]));
	const jobs = [...state.queue, ...state.jobs].flatMap((entry) => {
		const job = "session" in entry ? entry : undefined;
		const key = job ? job.task.key : entry.key;
		const item = byKey.get(key);
		const label = item ? `${repoNames.get(item.repoId)} #${item.number}` : key;
		const activity = "action" in entry ? workNames[entry.action] : entry.group;
		const status = job?.status ?? "queued";
		return matches(filter, label, item?.title ?? "", status, activity)
			? [{ entry, item, label, activity, status, job }]
			: [];
	});
	return (
		<div className={styles.scroll}>
			<div className={styles.actions}>
				<span className={styles.meta}>
					{used} active · Limit {limit} · {state.queue.length} queued
				</span>
				{!!state.jobs.length && (
					<Button
						hierarchy="secondary"
						disabled={busy || !!state.proposal || state.suspended}
						onClick={() => send({ op: "reviewWorktrees" })}
					>
						Review unused worktrees
					</Button>
				)}
			</div>
			{!jobs.length && (
				<Blank title={filter ? "No matches" : "No work sessions yet"}>
					Open an issue or pull request and choose an action to delegate it.
				</Blank>
			)}
			{jobs.map(({ entry, item, label, activity, status, job }) => (
				<article key={job?.session ?? entry.key} className={styles.entry}>
					<div className={styles.tools}>
						<span className={styles.meta}>
							{label} · {activity}
							{item && <AuthorBadge item={item} />}
						</span>
						<span className={styles.badge}>{status}</span>
					</div>
					<h3>{item?.title ?? "Item no longer monitored"}</h3>
					<div className={styles.actions}>
						{job && (
							<Button hierarchy="secondary" onClick={() => openSession(job.session)}>
								Open session
							</Button>
						)}
						{item && (
							<Button
								hierarchy="tertiary"
								onClick={() => go({ section: item.dependabot ? "dependabot" : "inbox", selected: [item.key] })}
							>
								View item
							</Button>
						)}
						{job && (
							<span className={styles.meta}>
								Updated <Stamp at={job.updatedAt} />
							</span>
						)}
					</div>
				</article>
			))}
		</div>
	);
}

function Notifications({ state, send, busy, filter, go }: AreaProps) {
	const alerts = state.alerts.filter((alert) => matches(filter, alert.text));
	const unread = alerts.filter((a) => !a.read).map((a) => a.id);
	return (
		<div className={styles.scroll}>
			{!!unread.length && (
				<Button
					hierarchy="secondary"
					disabled={busy}
					iconStart={<CheckIcon />}
					onClick={() => send({ op: "read", ids: unread })}
				>
					{filter ? "Mark results read" : "Mark all read"}
				</Button>
			)}
			{!alerts.length && (
				<Blank title={filter ? "No matches" : "No notifications"}>
					New activity and repository milestones will appear here.
				</Blank>
			)}
			{alerts.map((alert) => {
				const item = state.items.find((item) => item.key === alert.key);
				return (
					<article key={alert.id} className={styles.entry}>
						<div className={styles.meta}>
							{!alert.read && <span className={styles.badge}>New</span>}
							{item && <AuthorBadge item={item} />}
							<Stamp at={alert.at} />
						</div>
						<p>{alert.text}</p>
						<div className={styles.actions}>
							{item && (
								<Button
									hierarchy="secondary"
									onClick={() =>
										go({ section: item.dependabot ? "dependabot" : "inbox", selected: [item.key] })
									}
								>
									View item
								</Button>
							)}
							{!alert.read && (
								<Button
									hierarchy="tertiary"
									disabled={busy}
									onClick={() => send({ op: "read", ids: [alert.id] })}
								>
									Mark read
								</Button>
							)}
						</div>
					</article>
				);
			})}
		</div>
	);
}

function Area(props: AreaProps) {
	const { state, send } = props;
	switch (state.view.section) {
		case "inbox":
		case "dependabot":
			return <ItemList {...props} />;
		case "trending":
		case "repositories":
			return <Repositories {...props} />;
		case "work":
			return <Work {...props} />;
		case "notifications":
			return <Notifications {...props} />;
		case "settings":
			return (
				<div className={styles.scroll}>
					<Settings
						limit={sessionCapacity(state).limit}
						changeLimit={(limit) => void send({ op: "sessionLimit", limit })}
						state={state.rules}
						repos={state.repos}
						login={state.login}
						propose={(change) => void send({ op: "rules", change })}
					/>
				</div>
			);
	}
}

function Suggestion({ state, show }: { state: State; show: Go }) {
	const pending = state.repos.find((repo) => inclusion(state.rules, repo).pending);
	if (pending && state.view.section !== "settings")
		return (
			<Notice.Root semantic="warning">
				<Notice.Icon />
				<Notice.Title>Keep tracking {repoName(pending)}? It no longer matches.</Notice.Title>
				<Notice.Actions>
					<Notice.Action onClick={() => show({ section: "settings" })}>Review removals</Notice.Action>
				</Notice.Actions>
			</Notice.Root>
		);
	const alert = state.alerts.find(
		(entry) =>
			!entry.read &&
			entry.key &&
			entry.key !== state.view.selected[0] &&
			state.items.some((item) => item.key === entry.key),
	);
	const item = alert && state.items.find((i) => i.key === alert.key);
	if (!alert || !item) return null;
	return (
		<Notice.Root key={alert.id}>
			<Notice.Icon />
			<Notice.Title>{alert.text}</Notice.Title>
			<Notice.Actions>
				<Notice.Action
					onClick={() => show({ section: item.dependabot ? "dependabot" : "inbox", selected: [item.key] })}
				>
					Open {item.kind === "issue" ? "issue" : "PR"}
				</Notice.Action>
			</Notice.Actions>
		</Notice.Root>
	);
}

function Dashboard(props: InboxProps) {
	const { state, send, panel, openSession, busy, error } = props;
	const { view, proposal } = state;
	const drafts = useReplyDrafts();
	const reply = proposal?.review?.reply;
	const { section } = view;
	const narrow = useNarrowViewport();
	const [chat, setChat] = useState(!narrow);
	const [filter, setFilter] = useState(view.filter);
	const timer = useRef<number | undefined>(undefined);
	const repos = state.repos.filter((repo) => inclusion(state.rules, repo).included);
	const unread = state.alerts.filter((alert) => !alert.read).length;
	const areas = (Object.keys(sections) as Section[]).map((value) => ({
		value,
		label: sections[value][0] + (value === "notifications" && unread ? ` (${unread})` : ""),
	}));
	const home = section === "inbox" || section === "dependabot";
	useEffect(() => {
		window.clearTimeout(timer.current);
		setFilter(view.filter);
		return () => window.clearTimeout(timer.current);
	}, [view.filter]);
	function go(next: Partial<View>) {
		window.clearTimeout(timer.current);
		if (next.section) setFilter("");
		const base = next.section ? { section: next.section, selected: [], filter: "", repoId: "" } : { ...view, filter };
		void send({ op: "navigate", view: { ...base, ...next } });
	}
	function search(value: string) {
		setFilter(value);
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => go({ filter: value, selected: [] }), 220);
	}
	return (
		<div className={styles.root}>
			{narrow && chat ? (
				<AssistantHeader {...props} back={() => setChat(false)} />
			) : (
				<div className={styles.head}>
					<span className={styles.identity}>@{state.login}</span>
					<output className={styles.sync}>
						{busy ? (
							"Updating…"
						) : state.lastSync ? (
							<>
								Synced <Stamp at={state.lastSync} />
							</>
						) : (
							"Not synced"
						)}
					</output>
					<IconButton
						aria-label="Refresh GitHub"
						title="Refresh GitHub"
						disabled={busy}
						onClick={() => send({ op: "refresh" })}
					>
						<RefreshIcon />
					</IconButton>
					<Button
						hierarchy={chat ? "secondary" : "tertiary"}
						aria-expanded={chat}
						iconStart={<SmartToyIcon />}
						onClick={() => setChat(!chat)}
					>
						Assistant
					</Button>
				</div>
			)}
			{(error || state.error) && (
				<div role="alert" className={styles.error}>
					{error || state.error}
				</div>
			)}
			{proposal && (
				<PendingReview
					key={proposal.id}
					proposal={proposal}
					login={state.login}
					hidden={chat && narrow}
					autoOpen={props.requestedReview === proposal.id}
					busy={busy}
					error={error}
					decide={(op) =>
						send({ op, id: proposal.id }, () => {
							if (op === "approve" && reply)
								drafts.update(reply.key, (draft) => (draft?.text === reply.body ? undefined : draft));
						})
					}
				/>
			)}
			<div className={styles.body}>
				<main className={styles.main} hidden={narrow && chat}>
					{!narrow && (
						<nav aria-label="Dashboard" className={styles.nav}>
							{areas.map(({ value: key, label }) => {
								const Icon = sections[key][1];
								return (
									<Button
										key={key}
										hierarchy={key === section ? "secondary" : "tertiary"}
										iconStart={<Icon />}
										aria-current={key === section ? "page" : undefined}
										onClick={() => go({ section: key })}
									>
										{label}
									</Button>
								);
							})}
						</nav>
					)}
					<div className={styles.content}>
						<div className={styles.title}>
							{narrow ? (
								<Picker
									name="Dashboard section"
									choices={areas}
									id={section}
									select={(section) => go({ section })}
								/>
							) : (
								<h1>{sections[section][0]}</h1>
							)}
							{section !== "settings" && (
								<div className={styles.search}>
									<SearchField
										value={filter}
										onChange={search}
										placeholder={`Search ${sections[section][0].toLowerCase()}`}
										clearLabel="Clear search"
										autoFocus={false}
									/>
								</div>
							)}
							{home && repos.length > 0 && <Filters view={view} go={go} repos={repos} narrow={narrow} />}
						</div>
						<Area key={section} {...props} go={go} repos={repos} filter={filter} />
					</div>
				</main>
				{chat && (
					<aside aria-label="Command Center assistant" className={styles.chat}>
						{!narrow && (
							<div className={styles.chatHead}>
								<strong>Command Center assistant</strong>
								<Button
									hierarchy="tertiary"
									disabled={busy || !!state.proposal}
									onClick={() => send({ op: "session" })}
								>
									{state.dashboardSession ? "New session" : "Start session"}
								</Button>
								{state.dashboardSession && (
									<IconButton
										aria-label="Open assistant in Coding"
										title="Open in Coding"
										onClick={() => openSession(state.dashboardSession)}
									>
										<OpenInFullIcon />
									</IconButton>
								)}
								<IconButton aria-label="Hide assistant" onClick={() => setChat(false)}>
									<CloseIcon />
								</IconButton>
							</div>
						)}
						{!state.proposal && (
							<Suggestion
								state={state}
								show={(next) => {
									if (narrow) setChat(false);
									go(next);
								}}
							/>
						)}
						{panel ?? (
							<Blank title="Ask about your projects">
								Start a session to set up monitoring rules, triage issues and delegate work.
							</Blank>
						)}
					</aside>
				)}
			</div>
		</div>
	);
}

export function Inbox(props: InboxProps) {
	return props.state.login && !props.state.suspended ? (
		<ReplyDrafts key={props.state.login}>
			<Dashboard {...props} />
		</ReplyDrafts>
	) : (
		<Connect {...props} />
	);
}
