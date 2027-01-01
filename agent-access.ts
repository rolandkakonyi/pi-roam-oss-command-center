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

async function* approvalCards(ctx: Ctx<PiRoamPrincipal>, session: string) {
	if (!session || ctx.principal?.kind !== "person") return;
	const inbox = await ctx.get(RequestInbox, {});
	let after: RequestId | undefined;
	do {
		const page = await inbox.actionablePage({ limit: 100, after }, ctx);
		for (const { type, workspace, input, request } of page.rows) {
			if (type !== DashboardApproval.name || workspace !== session) continue;
			if (input && typeof input === "object" && !Array.isArray(input) && typeof input.id === "string" && input.id)
				yield { request, id: input.id };
		}
		after = page.next;
	} while (after);
}

// A missed or late receipt proves nothing about the GitHub outcome. Never replay the action.
export async function reconcileApprovals(
	ctx: Ctx<PiRoamPrincipal>,
	session: string,
	obsolete: (id: string) => boolean,
) {
	for await (const card of approvalCards(ctx, session)) {
		if (!obsolete(card.id)) continue;
		const request = withTicks(await ctx.get(Request, { request: card.request }), "respond");
		await request?.decline(
			{
				why: "Automatically closed by OSS Command Center: this proposal is no longer pending. Check the dashboard or GitHub for the outcome.",
			},
			ctx,
		);
	}
}

// Called after the owner’s decision consumes the proposal, even when revalidation or execution fails.
export async function settleApproval(
	ctx: Ctx<PiRoamPrincipal>,
	session: string,
	proposalId: string,
	decision: "approved" | "cancelled" | { error: string },
): Promise<void> {
	try {
		for await (const card of approvalCards(ctx, session)) {
			if (card.id !== proposalId) continue;
			const request = withTicks(await ctx.get(Request, { request: card.request }), "respond");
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
	} catch (error) {
		// The proposal is gone. Never prompt for a retry of the action; the card can still be dismissed.
		reportError("OSS Command Center: could not settle the proposal card", error);
	}
}
