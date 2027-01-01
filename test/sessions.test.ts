// Exercise native workspace placement, session control and request status against an isolated Pi with a scripted model.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	Question,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	agentAsks,
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import type { Job } from "../model.ts";
import { Sessions } from "../sessions.ts";

it("keeps one private dashboard with onboarding instructions until archived", async (t) => {
	const server = await testServer({}, context);
	t.after(() => server.close(context));
	const person = await owner(server, context);
	const sessions = new Sessions({ value: server }, person.person);
	await server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const dashboard = await sessions.dashboard(undefined, ctx, "Explain rule matches");
		assert.equal(await sessions.dashboard(dashboard, ctx), dashboard);
		const workspace = ids.workspace(dashboard);
		const info = (await ctx.get(Workspace, { workspace })).info.value;
		assert.ok(info.present && info.private);
		const instructions = await ctx.get(ThingsList, { workspace, kind: InstructionsKind.name, from: "" });
		const instructionList = await instructions.list.watch(ctx);
		const rows = instructionList.value.rows.filter((row) => row.from === null);
		await instructionList.stop();
		assert.equal(rows.length, 1);
		const instruction = await ctx.get(InstructionsKind.contract, {
			workspace,
			thing: idOf(InstructionsKind, rows[0])!,
		});
		assert.match(withTicks(instruction, "read")!.text.value, /Explain rule matches/);
		const home = await ctx.get(Workspace, { workspace: pi });
		await withTicks(home, "move")!.archiveWorkspace({ workspace, archived: true }, ctx);
		assert.notEqual(await sessions.dashboard(dashboard, ctx), dashboard);
	}, context);
});

it("runs and resumes work in isolated sessions under the same checkout and reports outstanding questions", async (t) => {
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const person = await owner(server, context);
	const sessions = new Sessions({ value: server }, person.person);
	await server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by: person, script: ["Reviewed.", "Resolved."] },
			context,
		);
		const checkout = join(server.home, "repo");
		const folder = join(server.home, "worktree");
		const another = join(server.home, "another");
		for (const dir of [checkout, folder, another]) await mkdir(dir);
		const defaultsList = await ctx.get(ThingsList, { workspace: pi, kind: SessionDefaultsKind.name, from: "" });
		const [entry] = (await until(defaultsList.list, (list) => list.rows.length > 0, ctx)).rows;
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: idOf(SessionDefaultsKind, entry)!,
		});
		await withTicks(defaults, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
		const work = { checkout, folder, name: "Review #5", prompt: "Review the change", requestId: uuidv7() };
		const startedAt = new Date().toISOString();
		const first = await sessions.launch(work, ctx);
		const project = ids.workspace(first.project);
		const location = (await nearestDefaults(project, ctx)).location;
		assert.ok(location?.kind === "folder");
		assert.equal(location.location.folder, checkout);
		const projectView = await ctx.get(Workspace, { workspace: project });
		await withTicks(projectView, "rename")!.setName({ name: "Unrelated name" }, ctx);
		const job: Job = {
			...first,
			key: "repo#5",
			task: { key: "repo#5", updatedAt: "" },
			action: "review",
			folder,
			status: "working",
			head: "abc",
			updatedAt: startedAt,
		};
		const session = ids.session(first.session);
		const view = await ctx.get(Workspace, { workspace: session });
		assert.equal(view.info.value.parent, first.project);
		const result = await until(
			view.activity!,
			(a) => a.attention === "failed" || (a.attention === "none" && !!a.summary?.answeredAt),
			ctx,
		);
		assert.notEqual(result.attention, "failed");
		assert.equal(await sessions.latest(job, ctx), "Reviewed.");
		assert.equal(await sessions.latest(job, ctx, true), "Reviewed.");
		assert.equal(await sessions.latest({ ...job, updatedAt: "2099-01-01T00:00:00Z" }, ctx, true), "");
		await assert.rejects(sessions.latest({ ...job, project: pi }, ctx), /original project/);
		assert.deepEqual(await sessions.statuses([job], ctx), { [first.session]: "idle" });
		assert.deepEqual(
			await sessions.launch({ ...work, existing: job, requestId: uuidv7(), prompt: "Resolve feedback" }, ctx),
			first,
		);
		await until(
			view.activity!,
			(a) =>
				a.attention === "failed" ||
				(a.attention === "none" && a.summary?.answeredAt !== result.summary?.answeredAt),
			ctx,
		);
		assert.equal(await sessions.latest(job, ctx), "Resolved.");
		await assert.rejects(sessions.launch({ ...work, existing: job, folder: another }, ctx), /moved away/);
		const second = await sessions.launch({ ...work, name: "Review #6", requestId: uuidv7(), folder: another }, ctx);
		assert.equal(second.project, first.project);
		assert.notEqual(second.session, first.session);
		await agentAsks(server.host, session, Question, { input: { question: "Continue?" }, why: "Review" }, context);
		assert.equal((await sessions.statuses([job], ctx))[first.session], "needs-you");
		assert.deepEqual(await sessions.unused([job], ctx), []);
		await withTicks(projectView, "move")!.archiveWorkspace({ workspace: session, archived: true }, ctx);
		assert.deepEqual(await sessions.unused([job], ctx), [job]);
		assert.deepEqual(await sessions.unused([{ ...job, folder: another }], ctx), []);
		await withTicks(projectView, "move")!.archiveWorkspace({ workspace: session, archived: false }, ctx);
		assert.deepEqual(await sessions.unused([job], ctx), []);
		await withTicks(view, "share")!.setPrivate({ private: false }, ctx);
		await assert.rejects(sessions.latest(job, ctx), /private work session/);
	}, context);
});
