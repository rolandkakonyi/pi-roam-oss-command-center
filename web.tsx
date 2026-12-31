import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	AppsIcon,
	appView,
	ErrorLine,
	type Held,
	homePath,
	NotAvailable,
	requestForm,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type HomeTileProps, homePart } from "@earendil-works/pi-roam/v1/web/home";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { ApprovalForm } from "./approval.tsx";
import { Dashboard, DashboardApp, messages } from "./contract.ts";
import { Inbox } from "./inbox.tsx";
import type { Detail } from "./model.ts";
import { Panel } from "./panel.tsx";
import { dashboard } from "./plugin.ts";
import { DashboardApproval } from "./requests.ts";
import type { Command, State } from "./state.ts";

function Tile({ onTile }: HomeTileProps) {
	const me = useMe();
	const { t } = useMessages(messages);
	const title = t("app");
	const owner = me?.kind === "person" && me.owner;
	useLayoutEffect(() => {
		onTile(
			owner
				? {
						title,
						path: homePath([], DashboardApp),
						glyph: {
							columns: 5,
							cells: [
								[0, 0, "blue"],
								[0, 2, "blue"],
								[0, 3, "blue"],
								[0, 4, "blue"],
								[2, 0, "coral"],
								[2, 2, "coral"],
								[2, 3, "coral"],
								[4, 0, "blue"],
								[4, 2, "blue"],
								[4, 3, "blue"],
								[4, 4, "blue"],
							],
						},
					}
				: null,
		);
	}, [onTile, title, owner]);
	return null;
}
const fields = ["snapshot"] as const;
function App() {
	const held = useHeld(Dashboard, {}, fields);
	switch (held.kind) {
		case "loading":
			return <p>Opening dashboard…</p>;
		case "failed":
			return <ErrorLine text={held.error} />;
		case "unavailable":
			return <NotAvailable />;
		case "ready":
			return held.held.data.snapshot ? <Screen held={held.held} /> : <p>Waiting for the local owner’s dashboard…</p>;
	}
}
function readResult(result: { kind: "failed"; error: string } | { kind: "done"; value: string }) {
	if (result.kind === "failed") throw new Error(result.error);
	const reply = JSON.parse(result.value);
	if (reply.error) throw new Error(reply.error);
	return reply;
}

function Screen({ held }: { held: Held<typeof Dashboard, typeof fields> }) {
	const { snapshot } = held.data;
	const state = useMemo(() => JSON.parse(snapshot) as State, [snapshot]);
	const { plain } = held;
	const links = useLinks();
	const action = useAction(plain);
	const { overlap: read } = useAction(plain);
	const [error, setError] = useState("");
	const [requestedReview, setRequestedReview] = useState<string>();
	const send = useCallback(
		async (command: Command, onApplied?: () => void) => {
			setError("");
			const result = await action.overlap((ctx) => plain.send({ command: JSON.stringify(command) }, ctx));
			if (result.kind === "failed") setError(result.error);
			else {
				const reply = JSON.parse(result.value);
				if (reply.error) setError(reply.error);
				else if (reply.applied) onApplied?.();
				if (reply.proposal) setRequestedReview(reply.proposal.id);
			}
		},
		[action.overlap, plain],
	);
	const detail = useCallback(
		async (key: string): Promise<Detail> => readResult(await read((ctx) => plain.detail({ key }, ctx))),
		[read, plain],
	);
	return (
		<Inbox
			state={state}
			requestedReview={requestedReview}
			send={send}
			detail={detail}
			readDraft={async (key) => {
				const command: Command = { op: "readDraft", key };
				return readResult(await read((ctx) => plain.send({ command: JSON.stringify(command) }, ctx))).body;
			}}
			busy={action.pending}
			error={error}
			panel={state.dashboardSession ? <Panel key={state.dashboardSession} session={state.dashboardSession} /> : null}
			openSession={(id) =>
				links.open({ kind: "workspace", workspace: id as WorkspaceId }, { kind: "app", app: CodingApp })
			}
		/>
	);
}

export default defineFacet((_host, self) => {
	appView(self, { id: DashboardApp, title: messages.message("app"), icon: AppsIcon, component: App });
	homePart(self, { slot: "tile", part: dashboard.id("tile"), component: Tile });
	requestForm(self, DashboardApproval, ApprovalForm);
	self.contribute(Translations, messages.translations);
});
