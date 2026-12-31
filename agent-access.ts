import {
	allow,
	type Ctx,
	constant,
	deny,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	RequestInbox,
	reportError,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { DashboardApproval } from "./requests.ts";

// The Agent remote publishes only this worker's role. Its run handler checks live session membership on every call.
export function admitAgent(_params: unknown, principal: PiRoamPrincipal) {
	return constant(principal.kind === "worker" ? allow({}) : deny("OSS Command Center: session workers only"));
}

// Called after the owner’s decision consumes the proposal, even when revalidation or execution fails.
export async function settleApproval(
	ctx: Ctx<PiRoamPrincipal>,
	session: string,
	proposalId: string,
	decision: "approved" | "cancelled" | { error: string },
): Promise<void> {
	if (!session || ctx.principal?.kind !== "person") return;
	try {
		const inbox = await ctx.get(RequestInbox, {});
		let after: RequestId | undefined;
		do {
			const page = await inbox.actionablePage({ limit: 100, after }, ctx);
			for (const row of page.rows) {
				if (row.type !== DashboardApproval.name || row.workspace !== session) continue;
				const input = row.input;
				if (!input || typeof input !== "object" || Array.isArray(input) || input.id !== proposalId) continue;
				const request = withTicks(await ctx.get(Request, { request: row.request }), "respond");
				if (!request) return;
				if (decision === "approved") await request.answer({ answer: {} }, ctx);
				else {
					const why =
						decision === "cancelled"
							? "Cancelled in OSS Command Center"
							: `Automatically closed by OSS Command Center: ${decision.error}`;
					await request.decline({ why: why.slice(0, 4000) }, ctx);
				}
				return;
			}
			after = page.next;
		} while (after);
	} catch (error) {
		// The proposal is gone. Never prompt for a retry of the action; the card can still be dismissed.
		reportError("OSS Command Center: could not settle the proposal card", error);
	}
}
