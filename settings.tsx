import { Button, ButtonLink, Dropdown, Input, Search, TextArea } from "@earendil-works/elanor-react";
import { useRef, useState } from "react";
import type { Repo } from "./model.ts";
import {
	type Condition,
	describe,
	type Expr,
	type Field,
	inclusion,
	operators,
	permissions,
	type Rule,
	type RulesState,
	repoName,
} from "./rules.ts";
import styles from "./settings.module.css";
import { defaultSessionLimit, maxSessionLimit } from "./state.ts";

type Props = { state: RulesState; repos: Repo[]; login: string; propose: (change: unknown) => void };

function Pick<T extends string>({
	label,
	value,
	choices,
	names,
	change,
}: {
	label: string;
	value: T;
	choices: readonly T[];
	names?: Partial<Record<T, string>>;
	change: (v: T) => void;
}) {
	return (
		<Dropdown.Root<T>
			value={value}
			onValueChange={(v) => {
				if (v !== null) change(v);
			}}
		>
			<Dropdown.Trigger aria-label={label} density="compact">
				<Dropdown.Value>{names?.[value] ?? value}</Dropdown.Value>
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{choices.map((v) => (
								<Dropdown.Item key={v} value={v}>
									<Dropdown.ItemIndicator />
									<Dropdown.ItemText>{names?.[v] ?? v}</Dropdown.ItemText>
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
const fieldNames: Record<Field, string> = {
	owner: "Owner",
	name: "Name",
	repo: "Repository",
	stars: "Stars",
	forks: "Fork count",
	topic: "Topic",
	language: "Primary language",
	permission: "Permission",
	archived: "Archived",
	fork: "Is a fork",
	template: "Template",
	updatedAt: "Last activity (UTC)",
	ageDays: "Days since activity",
};
const comparisons = {
	eq: "is",
	gte: "at least",
	lte: "at most",
	prefix: "starts with",
	suffix: "ends with",
	glob: "matches",
};
const samples: Record<Field, Condition["value"]> = {
	name: "",
	repo: "",
	owner: "$me",
	permission: "WRITE",
	updatedAt: "",
	ageDays: 30,
	topic: "",
	language: "",
	stars: 1,
	forks: 1,
	archived: false,
	fork: false,
	template: false,
};
function condition(field: Field): Condition {
	return {
		field,
		op:
			field === "name"
				? "prefix"
				: field === "ageDays"
					? "lte"
					: (operators[field].find((op) => op === "gte") ?? "eq"),
		value: samples[field],
	};
}
function Expression({ expr, change, path = "1" }: { expr: Expr; change: (expr: Expr) => void; path?: string }) {
	if ("not" in expr)
		return (
			<div className={styles.group}>
				<Button hierarchy="tertiary" onClick={() => change(expr.not)}>
					Remove NOT
				</Button>
				<Expression expr={expr.not} change={(not) => change({ not })} path={path} />
			</div>
		);
	if ("field" in expr) {
		const { field, op, value } = expr;
		const numeric = typeof samples[field] === "number";
		const hint =
			field === "name" && op === "glob"
				? "pi-*-demo"
				: field === "owner"
					? "$me or organization"
					: field === "repo"
						? "owner/name"
						: field === "updatedAt"
							? "YYYY-MM-DD"
							: "Value";
		return (
			<div className={styles.row}>
				<Pick
					label="Property"
					choices={Object.keys(fieldNames) as Field[]}
					names={fieldNames}
					value={field}
					change={(f) => change(condition(f))}
				/>
				{operators[field].length > 1 && (
					<Pick
						label="Comparison"
						choices={operators[field]}
						names={comparisons}
						value={op}
						change={(op) => change({ ...expr, op })}
					/>
				)}
				{typeof value === "boolean" ? (
					<Pick
						label="Value"
						choices={["true", "false"]}
						value={String(value)}
						change={(v) => change({ ...expr, value: v === "true" })}
					/>
				) : field === "permission" ? (
					<Pick
						label="Permission level"
						choices={permissions}
						value={String(value)}
						change={(v) => change({ ...expr, value: v })}
					/>
				) : (
					<Input
						aria-label={`${fieldNames[field]} value`}
						className={styles.term}
						placeholder={hint}
						value={String(value)}
						inputMode={numeric ? "numeric" : "text"}
						onChange={(e) => {
							const v = e.target.value;
							change({ ...expr, value: numeric && /^\d+$/.test(v) ? Number(v) : v });
						}}
					/>
				)}
				<Button hierarchy="tertiary" onClick={() => change({ not: expr })}>
					NOT
				</Button>
				<Button hierarchy="tertiary" onClick={() => change({ all: [expr, condition("owner")] })}>
					Group
				</Button>
			</div>
		);
	}
	const all = "all" in expr,
		terms = all ? expr.all : expr.any;
	const update = (children: Expr[]) => change(all ? { all: children } : { any: children });
	return (
		<div className={styles.group}>
			<div className={styles.row}>
				<Pick
					label="Match conditions"
					choices={["all", "any"]}
					names={{ all: "All (AND)", any: "Any (OR)" }}
					value={all ? "all" : "any"}
					change={(v) => change(v === "all" ? { all: terms } : { any: terms })}
				/>
				<Button hierarchy="tertiary" onClick={() => change({ not: expr })}>
					NOT group
				</Button>
			</div>
			{terms.map((term, i) => {
				const slot = `${path}.${i}`;
				return (
					<div className={styles.row} key={slot}>
						<Expression expr={term} path={slot} change={(newTerm) => update(terms.with(i, newTerm))} />
						<Button
							hierarchy="tertiary"
							aria-label={`Remove condition ${slot}`}
							onClick={() => {
								const remaining = terms.toSpliced(i, 1);
								if (remaining.length > 1) update(remaining);
								else change(remaining[0] ?? condition("owner"));
							}}
						>
							Remove
						</Button>
					</div>
				);
			})}
			<Button hierarchy="secondary" onClick={() => update([...terms, condition("stars")])}>
				Add condition
			</Button>
		</div>
	);
}

function Editor({ current, propose, close }: { current?: Rule; propose: Props["propose"]; close: () => void }) {
	const [rule, set] = useState<Rule>(
		current ?? { name: "", retention: "while", when: { all: [condition("owner"), condition("fork")] } },
	);
	return (
		<div className={styles.card}>
			<div className={styles.row}>
				<Input
					aria-label="Rule name"
					placeholder="Rule name"
					className={styles.term}
					value={rule.name}
					onChange={(e) => set({ ...rule, name: e.target.value })}
				/>
				<Pick
					label="Retention"
					choices={["while", "once"]}
					names={{ while: "While matching", once: "Keep after first match" }}
					value={rule.retention}
					change={(retention) => set({ ...rule, retention })}
				/>
			</div>
			<Expression expr={rule.when} change={(when) => set({ ...rule, when })} />
			<p>
				Use $me for your login and * in name patterns. Group conditions for AND or OR. Editing a rule resets its
				retained matches.
			</p>
			<div className={styles.row}>
				<Button
					disabled={!rule.name.trim()}
					onClick={() => propose(current ? { op: "edit", name: current.name, rule } : { op: "add", rule })}
				>
					Preview rule
				</Button>
				<Button hierarchy="tertiary" onClick={close}>
					Cancel
				</Button>
			</div>
		</div>
	);
}

function Transfer({ state, propose }: Pick<Props, "state" | "propose">) {
	const [value, setValue] = useState("");
	const [error, setError] = useState("");
	const preview = () => {
		let config: unknown;
		try {
			config = JSON.parse(value);
		} catch {
			setError("Paste valid JSON before previewing.");
			return;
		}
		propose({ op: "import", config });
	};
	return (
		<details className={styles.fold}>
			<summary>Import or export</summary>
			<p>
				Version 1 includes rules, repository overrides and attention preferences only. A preview compares the
				replacement to your current settings.
			</p>
			<ButtonLink
				hierarchy="secondary"
				download="oss-command-center.json"
				href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(state.config, null, 2))}`}
			>
				Export JSON
			</ButtonLink>
			<TextArea
				rows={4}
				monospace
				value={value}
				aria-label="Configuration JSON"
				placeholder="Paste exported JSON"
				onChange={(e) => {
					setValue(e.target.value);
					setError("");
				}}
			/>
			{error && <p role="alert">{error}</p>}
			<Button hierarchy="secondary" disabled={!value.trim()} onClick={preview}>
				Preview import
			</Button>
		</details>
	);
}

function Portfolio({ state, repos, propose, login }: Props) {
	const [query, search] = useState("");
	const [filter, setFilter] = useState("all");
	const [limit, show] = useState(25);
	const found = repos.filter((repo) => {
		const { included } = inclusion(state, repo);
		return (
			(filter === "all" || included === (filter === "included")) &&
			repoName(repo).toLowerCase().includes(query.trim().toLowerCase())
		);
	});
	return (
		<section className={styles.section}>
			<h3>Repository decisions</h3>
			<div className={styles.row}>
				<Search
					aria-label="Find repositories"
					placeholder="Find owner/name"
					value={query}
					onChange={(e) => search(e.target.value)}
				/>
				<Pick
					label="Show"
					choices={["all", "included", "excluded"]}
					names={{ all: "All", included: "Included", excluded: "Excluded" }}
					value={filter}
					change={setFilter}
				/>
				<span>{found.length} results</span>
			</div>
			{found.slice(0, limit).map((repo) => {
				const name = repoName(repo),
					key = name.toLowerCase();
				const m = inclusion(state, repo);
				const override = state.config.include.includes(key) || state.config.exclude.includes(key);
				return (
					<details className={styles.fold} key={repo.id}>
						<summary>
							{name} · {m.pending ? "Pending removal" : m.included ? "Included" : "Excluded"}
						</summary>
						{m.reasons.map((reason) => (
							<p key={reason}>{reason}</p>
						))}
						<div className={styles.row}>
							{!m.pending && (
								<Button
									hierarchy="secondary"
									onClick={() => propose({ op: m.included ? "exclude" : "include", repo: name })}
								>
									{state.matches[repo.id]?.defer ? "Stop now" : m.included ? "Exclude" : "Include"}
								</Button>
							)}
							{override && (
								<Button hierarchy="tertiary" onClick={() => propose({ op: "clear", repo: name })}>
									Use rules
								</Button>
							)}
							<span>Attention</span>
							<Pick
								label={`Attention for ${name}`}
								choices={["default", "mine", "all"]}
								value={m.attention}
								names={{
									default:
										repo.owner.toLowerCase() === login.toLowerCase() ? "Default · all" : "Default · mine",
									mine: "Mine only",
									all: "Everything",
								}}
								change={(value) => propose({ op: "attention", repo: name, value })}
							/>
						</div>
					</details>
				);
			})}
			{found.length > limit && (
				<Button hierarchy="tertiary" onClick={() => show(limit + 25)}>
					Show more
				</Button>
			)}
		</section>
	);
}
function Rules({ state, repos, login, propose }: Props) {
	const [editing, edit] = useState<{ rule?: Rule }>();
	const heading = useRef<HTMLHeadingElement>(null);
	const pending = repos.filter((repo) => inclusion(state, repo).pending);
	return (
		<>
			{pending.length > 0 && (
				<section className={styles.section}>
					<h3>Pending removal · {pending.length}</h3>
					<p>
						Monitoring continues until you decide. Stopping excludes this repository without deleting its work,
						history or checkout.
					</p>
					{pending.map((repo) => {
						const name = repoName(repo);
						const resolve = (action: string) => propose({ op: "resolve", repo: name, action });
						return (
							<div className={styles.card} key={repo.id}>
								<strong>{name}</strong>
								<p>{inclusion(state, repo).reasons.slice(1).join(" · ")}</p>
								<div className={styles.row}>
									<Button hierarchy="secondary" onClick={() => resolve("stop")}>
										Stop now
									</Button>
									<Button hierarchy="secondary" onClick={() => resolve("finish")}>
										Stop after work
									</Button>
									<Button hierarchy="secondary" onClick={() => resolve("keep")}>
										Keep tracking
									</Button>
									<Button
										hierarchy="tertiary"
										onClick={() => {
											if (state.config.rules.length <= 1) edit({ rule: state.config.rules[0] });
											heading.current?.focus();
										}}
									>
										Revise rules
									</Button>
								</div>
							</div>
						);
					})}
				</section>
			)}
			<section className={styles.section}>
				<div className={styles.row}>
					<h3 ref={heading} tabIndex={-1}>
						Inclusion rules
					</h3>
					<Button hierarchy="secondary" onClick={() => edit({})}>
						Add rule
					</Button>
				</div>
				<p>
					Tracking {repos.filter((r) => inclusion(state, r).included).length} of {repos.length} public repositories
					available to @{login}. Any matching rule includes a repository. Explicit exclusions win.
				</p>
				{!state.config.rules.length && (
					<p>
						Describe your portfolio in the dashboard session, for example: “Track my non-fork projects after their
						first star.” Or add a rule here. Nothing changes until you approve.
					</p>
				)}
				{editing && (
					<Editor
						key={editing.rule?.name ?? ""}
						current={editing.rule}
						close={() => edit(undefined)}
						propose={propose}
					/>
				)}
				{state.config.rules.map((rule) => (
					<div key={rule.name} className={styles.card}>
						<div className={styles.row}>
							<strong>{rule.name}</strong>
							<span>{rule.retention === "once" ? "Keep after first match" : "While matching"}</span>
							<Button hierarchy="tertiary" onClick={() => edit({ rule })}>
								Edit
							</Button>
							<Button hierarchy="tertiary" onClick={() => propose({ op: "remove", name: rule.name })}>
								Remove
							</Button>
						</div>
						<p>{describe(rule.when)}</p>
					</div>
				))}
			</section>
		</>
	);
}
const sessionLimits = Array.from({ length: maxSessionLimit }, (_, i) => String(i + 1));

export function Settings({
	limit,
	changeLimit,
	...props
}: Props & { limit: number; changeLimit: (limit: number) => void }) {
	const { state, propose } = props;
	return (
		<div className={styles.settings} data-selectable="">
			<section className={styles.section}>
				<div className={styles.row}>
					<h3>Parallel work sessions</h3>
					<div className={styles.limit}>
						<Pick
							label="Parallel work sessions"
							choices={sessionLimits}
							value={String(limit)}
							change={(value) => changeLimit(Number(value))}
						/>
					</div>
				</div>
				<p>
					Limit work across all repositories, including Dependabot reviews and sessions waiting for you. The
					assistant doesn’t count. Lowering the limit won’t stop running work. Default: {defaultSessionLimit}.
				</p>
			</section>
			<Rules {...props} key={JSON.stringify(state.config)} />
			<details className={styles.fold}>
				<summary>Change history · {state.history.length}</summary>
				{state.history.length ? (
					<Button hierarchy="secondary" onClick={() => propose({ op: "undo" })}>
						Preview undo
					</Button>
				) : (
					<p>No configuration changes yet.</p>
				)}
				{state.history.toReversed().map((entry) => (
					<div key={entry.at} className={styles.card}>
						<time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
						<pre>{entry.summary}</pre>
					</div>
				))}
			</details>
			<Transfer {...props} key={props.login} />
			<Portfolio {...props} />
		</div>
	);
}
