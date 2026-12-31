import assert from "node:assert/strict";
import childProcess from "node:child_process";
import type { TestContext } from "node:test";

export function mockDiscovery(t: TestContext, issues: object[] = []) {
	const login = "DashboardTestFixture";
	const original = childProcess.execFile;
	t.mock.method(
		childProcess,
		"execFile",
		(
			file: string,
			args: string[],
			options: childProcess.ExecFileOptions,
			done: (err: Error | null, output: string | Buffer) => void,
		) => {
			if (file !== "gh") return original(file, args, options, done);
			assert.deepEqual(args, ["auth", "token", "--hostname", "github.com", "--user", login]);
			done(null, "only-an-offline-fixture");
		},
	);
	const page = { nodes: [], pageInfo: { hasNextPage: false } };
	const repository = {
		id: "repo",
		owner: { login },
		name: "demo",
		visibility: "PUBLIC",
		isArchived: false,
		viewerPermission: "ADMIN",
		stargazerCount: 0,
		forkCount: 0,
		isFork: false,
		isTemplate: false,
		updatedAt: "2026-03-01T00:00:00Z",
		repositoryTopics: { nodes: [] },
		issues: { ...page, nodes: issues },
		pullRequests: page,
	};
	const realFetch = fetch;
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		if (!String(url).startsWith("https://api.github.com/")) return realFetch(url, opts);
		assert.equal(url, "https://api.github.com/graphql");
		return Response.json({ data: { viewer: { login, repositories: { ...page, nodes: [repository] } }, repository } });
	});
	return login;
}
