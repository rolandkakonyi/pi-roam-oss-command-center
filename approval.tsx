import { Button, Stack } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useAction, useHeld, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Dashboard } from "./contract.ts";
import { currentProposal, type DashboardApproval } from "./requests.ts";
import type { Command, State } from "./state.ts";

type Props = RequestFormProps<Static<typeof DashboardApproval.input>, Static<typeof DashboardApproval.answer>>;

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
	const current = currentProposal(JSON.parse(data.snapshot) as State, form.workspace, form.input);
	const disabled = form.pending || form.refreshing || action.pending;
	async function decide(op: "approve" | "cancel") {
		setError("");
		const command: Command = { op, id: form.input.id };
		// The owner RPC also settles the native request. No request answer can initiate a dashboard action.
		const result = await action.run((ctx) => plain.send({ command: JSON.stringify(command) }, ctx));
		if (result.kind === "done") setError(JSON.parse(result.value).error ?? "");
	}

	return (
		<Stack gap="small" align="stretch">
			<div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{form.input.summary}</div>
			{error || action.error || form.failed ? (
				<ErrorLine text={error || action.error || "Could not dismiss this request."} />
			) : null}
			{current ? (
				<Stack direction="row" gap="small" wrap="wrap">
					<Button disabled={disabled} onClick={() => void decide("approve")}>
						Approve
					</Button>
					<Button disabled={disabled} hierarchy="secondary" onClick={() => void decide("cancel")}>
						Cancel
					</Button>
				</Stack>
			) : action.pending ? (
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
