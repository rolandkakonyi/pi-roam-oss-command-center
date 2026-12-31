import { Button, Stack } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	SheetFrame,
	useAction,
	useHeld,
	useRequest,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./approval.module.css";
import { Dashboard } from "./contract.ts";
import { currentProposal, type DashboardApproval } from "./requests.ts";
import type { Command, Proposal, State } from "./state.ts";

type Props = RequestFormProps<Static<typeof DashboardApproval.input>, Static<typeof DashboardApproval.answer>>;

type ReviewProps = {
	proposal: Proposal;
	login: string;
	busy: boolean;
	error?: string;
	decide: (op: "approve" | "cancel") => void;
};

function Review({ proposal, login, busy, error, decide }: ReviewProps) {
	const reply = proposal.review?.reply;
	return (
		<Stack align="stretch" gap="medium">
			{reply ? (
				<>
					<div className={styles.summary}>
						<strong>{proposal.review?.target}</strong>
						<br />
						{reply.title}
					</div>
					{reply.head && (
						<details className={styles.revision}>
							<summary>Revision {reply.head.slice(0, 7)}</summary>
							<code>{reply.head}</code>
						</details>
					)}
					<strong className={styles.summary}>Public as @{login}</strong>
					<div className={styles.reply} data-selectable="">
						{reply.body}
					</div>
				</>
			) : (
				<>
					<div className={styles.account}>GitHub account · @{login}</div>
					<div className={styles.summary} data-selectable="">
						{proposal.summary}
					</div>
				</>
			)}
			{error && <ErrorLine text={error} />}
			<div className={styles.actions}>
				<Button hierarchy="secondary" disabled={busy} onClick={() => decide("cancel")}>
					Cancel proposal
				</Button>
				<Button hierarchy="primary" disabled={busy} onClick={() => decide("approve")}>
					{proposal.review?.confirm ?? "Approve"}
				</Button>
			</div>
		</Stack>
	);
}

export function PendingReview({ autoOpen, hidden, ...props }: ReviewProps & { autoOpen: boolean; hidden: boolean }) {
	const sheet = useSheet();
	const { open } = sheet;
	const { title, review, id } = props.proposal;
	useEffect(() => {
		if (autoOpen) open(id);
	}, [autoOpen, id, open]);
	return (
		<>
			{!hidden && (
				<div className={styles.pending}>
					<span>{review?.target ?? title}</span>
					<Button hierarchy="secondary" onClick={() => open(id)}>
						{review?.open ?? "Review proposal"}
					</Button>
				</div>
			)}
			{sheet.isOpen(id) && (
				<SheetFrame title={title} onClose={sheet.close}>
					<Review {...props} />
				</SheetFrame>
			)}
		</>
	);
}

// Pi's sheet shows the decline status, but the reason is only on the authorized request view.
function DeclineReason({ request }: Pick<Props, "request">) {
	const outcome = useRequest(request).view?.outcome;
	return outcome?.kind === "declined" && outcome.why ? <p>{outcome.why}</p> : null;
}

export function ApprovalForm(form: Props) {
	const hold = useHeld(Dashboard, form.canAnswer ? {} : undefined, ["snapshot"]);
	const action = useAction(hold.kind === "ready" ? hold.held.plain : undefined);
	const [error, setError] = useState("");
	if (form.status === "declined" && !form.compact) return <DeclineReason request={form.request} />;
	if (!form.canAnswer) return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <p>Only the dashboard owner can decide this proposal.</p>;
	if (hold.kind !== "ready" || !hold.held.data.snapshot) return <p>Checking current proposal…</p>;

	const { plain, data } = hold.held;
	const state = JSON.parse(data.snapshot) as State;
	const current = currentProposal(state, form.workspace, form.input);
	const disabled = form.pending || form.refreshing || action.pending;
	async function decide(op: "approve" | "cancel") {
		setError("");
		const command: Command = { op, id: form.input.id };
		// The owner RPC also settles the native request. No request answer can initiate a dashboard action.
		const result = await action.run((ctx) => plain.send({ command: JSON.stringify(command) }, ctx));
		if (result.kind === "done") setError(JSON.parse(result.value).error ?? "");
	}

	if (current && state.proposal) {
		if (form.compact)
			return (
				<Button className={styles.open} hierarchy="secondary" disabled={disabled} onClick={form.openSheet}>
					{state.proposal.review?.open ?? "Review proposal"}
				</Button>
			);
		return (
			<Review
				login={state.login}
				proposal={state.proposal}
				decide={decide}
				busy={disabled}
				error={error || action.error}
			/>
		);
	}
	return (
		<Stack gap="small" align="stretch">
			<div className={styles.summary}>{form.input.summary}</div>
			{error || action.error || form.failed ? (
				<ErrorLine text={error || action.error || "Could not dismiss this request."} />
			) : null}
			{action.pending ? (
				<p>Processing decision…</p>
			) : (
				<>
					<span>This proposal is no longer current. Dismissing will not change the dashboard.</span>
					<Button disabled={disabled} hierarchy="secondary" onClick={() => void form.decline("Obsolete proposal")}>
						Dismiss
					</Button>
				</>
			)}
		</Stack>
	);
}
