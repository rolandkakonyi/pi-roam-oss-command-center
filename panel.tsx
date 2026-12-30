import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionView } from "@earendil-works/pi-roam/v1/transcript";
import { HostedView } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./panel.module.css";

// Host Pi's session view so transcript, composer, approvals and read marks behave just as in Coding.
export function Panel({ session }: { session: string }) {
	const [piece, setPiece] = useState<readonly string[]>([]);
	return (
		<div className={styles.panel}>
			<HostedView
				target={{ kind: "workspace", workspace: session as WorkspaceId }}
				view={SessionView}
				piece={piece}
				onPiece={setPiece}
			/>
		</div>
	);
}
