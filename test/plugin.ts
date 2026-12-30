import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

// Chord refuses built-in contracts under the plugin's own node_modules. Stage the plugin
// apart from the installed Pi runtime, just as on a maintainer's machine.
const source = join(import.meta.dirname, "..");
const temporary = async () => realpath(await mkdtemp(join(tmpdir(), "pi-roam-oss-command-center-")));
const clean = (root: string) => rm(root, { recursive: true, force: true });

async function copyPlugin(root: string) {
	for (const file of await readdir(source)) {
		if (/\.(tsx?|css)$/.test(file) || file === "plugin.json" || file === "package.json" || file === "tsconfig.json") {
			await copyFile(join(source, file), join(root, file));
		}
	}
	await symlink(join(source, "node_modules"), join(root, "node_modules"), "junction");
}

export async function stage(t: TestContext): Promise<string> {
	const root = await temporary();
	t.after(() => clean(root));
	await copyPlugin(root);
	return root;
}

// The component runner discovers its plugin by walking up from the test file.
if (import.meta.main) {
	const root = await temporary();
	try {
		await copyPlugin(root);
		await cp(join(source, "test"), join(root, "test"), { recursive: true });
		const files = process.argv.slice(2);
		const result = spawnSync(
			process.execPath,
			[
				"--disable-warning=ExperimentalWarning",
				"--import",
				"@earendil-works/pi-roam/v1/testing/register",
				"--test",
				"--test-timeout=120000",
				"--test-force-exit",
				...(files.length ? files : ["test/*.test.tsx"]),
			],
			{ cwd: root, stdio: "inherit" },
		);
		if (result.error) throw result.error;
		process.exitCode = result.status ?? 1;
	} finally {
		await clean(root);
	}
}
