import { editor, obj, str } from "@earendil-works/pi-roam/v1";
import { dashboard } from "./plugin.ts";
import type { Proposal, State } from "./state.ts";

// A receipt of a decision, not a capability: only Dashboard.send as the owner applies anything.
export const DashboardApproval = dashboard.request("approval", {
	version: 1,
	input: obj({ id: str(), title: str(), summary: str(), createdAt: str() }),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: editor },
	title: "OSS Command Center",
	describe: ({ title }) => title,
	waiting: "Waiting for the maintainer to review a dashboard proposal",
});

export function currentProposal(
	state: Pick<State, "dashboardSession" | "proposal">,
	workspace: string,
	input: Proposal,
): boolean {
	const current = state.proposal;
	return (
		state.dashboardSession === workspace &&
		current?.id === input.id &&
		current.createdAt === input.createdAt &&
		current.title === input.title &&
		current.summary === input.summary
	);
}
