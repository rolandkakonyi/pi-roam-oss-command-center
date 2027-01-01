import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { dashboard } from "./plugin.ts";

export const DashboardApp = dashboard.app("app");
export const messages = dashboard.messages({ en: { app: "OSS Command Center" }, de: { app: "OSS Command Center" } });

export const Dashboard = dashboard.remote("dashboard", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { snapshot: str() },
	methods: {
		send: method(obj({ command: str({ max: 500000 }) }), str()),
		detail: method(obj({ key: str({ max: 512 }) }), str()),
	},
});
export const Agent = dashboard.remote("agent", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { role: str() },
	methods: {
		run: method(obj({ input: str({ max: 600000 }) }), str()),
	},
});
