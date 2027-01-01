// A real page exercises nested session views, including Pi's composer and its permissions.
import assert from "node:assert/strict";
import { it } from "node:test";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { Panel } from "../panel.tsx";

it("hosts the requested private session's native composer in the panel", async () => {
	const page = await componentPage({ as: "owner" });
	const session = await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.pi,
		name: "OSS Command Center",
		by: { kind: "person", person: page.person },
		input: { shared: false, location: null },
	});
	page.render(<Panel session={session} />);
	await waitFor(() =>
		assert.ok(document.querySelector(`[data-transcript-session="${session}"] [data-composer-field]`)),
	);
	await page.loaded();
});
