import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import { edit, load } from "@mockingbird/timeline";
import { initProject, keep, newThread, saveVersion, threadDir } from "@mockingbird/versions";
import { mcpTools } from "../src/mcp/tools.ts";
import { startOptions } from "../src/workspace/instructions.ts";

/** Several versions of a video, and the ideas already tried (#970). */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-versions-")));
  dirs.push(d);
  return d;
};

const tool = (args: Record<string, unknown>) => {
  const found = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "edit");
  if (!found) throw new Error("no edit tool");
  return found.run(args) as Promise<string>;
};

/** A project in `videos/a`, with a clip and everything else a path or a yes can be in. */
function first(dir: string): string {
  const file = join(dir, "videos", "a", "project.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(join(dirname(file), "title.html"), "<p>title</p>");
  writeFileSync(join(dirname(file), "lofi.js"), "export default 1;");
  edit(file, [
    { op: "add", type: "clip", path: "../../footage/talk.mp4", from: 0, to: 5 },
    { op: "add", type: "overlay", page: "title.html", from: 0, to: 2 },
    { op: "add", type: "audio", generator: { generator: "lofi.js" } },
    { op: "set", tried: ["opens on a wall of drawers"] },
    { op: "set", look: { approved: true, by: "user", mood: "calm" } },
  ]);
  return file;
}

test("from copies a project, rebased, without the user's yes, then applies ops", async () => {
  const dir = temp();
  const from = first(dir);
  const project = join(dir, "videos", "b", "project.json");
  const out = await tool({ project, from, ops: [{ op: "trim", id: "c1", to: 4 }] });
  expect(out).toContain("opens on a wall of drawers");
  expect(out).toContain("The look wasn't copied");
  const made = load(project).project;
  expect(made.clips[0]).toMatchObject({ path: "../../footage/talk.mp4", to: 4 });
  expect(made.inserts[0]?.path).toBe("../a/title.html");
  expect(made.audio[0]?.generator?.generator).toBe("../a/lofi.js");
  expect(made.look).toBeUndefined();
  expect(load(from).project.clips[0]?.to).toBe(5);
});

test("a copy beside the first keeps its paths and look, but not the yes", async () => {
  const dir = temp();
  const from = first(dir);
  const project = join(dir, "videos", "a", "two.json");
  await tool({ project, from });
  const made = load(project).project;
  expect(made.inserts[0]?.path).toBe("title.html");
  expect(made.look).toEqual({ mood: "calm" });
});

test("from never writes over a project, and a failed copy leaves no file", async () => {
  const dir = temp();
  const from = first(dir);
  await expect(tool({ project: from, from })).rejects.toThrow("already there");
  await expect(tool({ project: from, from: 1 })).rejects.toThrow("from must be");
  expect(existsSync(from)).toBe(true);
  const project = join(dir, "videos", "b", "project.json");
  await expect(tool({ project, from, ops: [{ op: "remove", id: "no" }] })).rejects.toThrow();
  expect(existsSync(project)).toBe(false);
  await expect(tool({ project, from: join(dir, "none.json") })).rejects.toThrow("No project");
});

test("in a thread, a copy of the project's own video names footage so it survives Keep", async () => {
  const home = temp();
  const dir = join(home, "p");
  mkdirSync(join(dir, "footage"), { recursive: true });
  writeFileSync(join(dir, "footage", "talk.mp4"), "video");
  first(dir);
  initProject(dir);
  saveVersion(dir);
  newThread(dir, "t1", home);
  const thread = threadDir(dir, "t1");
  const project = join(thread, "videos", "c", "project.json");
  const was = process.env.MOCKINGBIRD_THREAD;
  process.env.MOCKINGBIRD_THREAD = thread;
  try {
    await tool({ project, from: join(dir, "videos", "a", "project.json") });
  } finally {
    if (was === undefined) delete process.env.MOCKINGBIRD_THREAD;
    else process.env.MOCKINGBIRD_THREAD = was;
  }
  const made = load(project).project;
  expect(made.clips[0]?.path).toBe("../../footage/talk.mp4");
  expect(made.inserts[0]?.path).toBe("../a/title.html");
  expect(made.audio[0]?.generator?.generator).toBe("../a/lofi.js");
  keep(thread, "kept");
  const kept = join(dir, "videos", "c", "project.json");
  const source = load(kept).project.clips[0]?.path as string;
  expect(existsSync(join(dirname(kept), source))).toBe(true);
});

test("tried is one short line an idea", () => {
  const file = join(temp(), "project.json");
  expect(() => edit(file, [{ op: "set", tried: ["a\nb"] }])).toThrow("one line");
  expect(() => edit(file, [{ op: "set", tried: "a" }])).toThrow("list of lines");
  expect(() => edit(file, [{ op: "set", tried: Array(51).fill("a") }])).toThrow("50 ideas");
});

test("a thread's agent is told what only the other threads tried", () => {
  const home = temp();
  const [mine, other] = [join(home, "mine"), join(home, "other")];
  for (const [dir, tried] of [
    [mine, ["shared idea"]],
    [other, ["shared idea", "opens on a map"]],
  ] as const) {
    mkdirSync(dir);
    edit(join(dir, "videos", "a", "project.json"), [{ op: "set", tried }]);
  }
  const row: WorkspaceThread = {
    ...{ id: "t", projectId: "p", name: "t", dir: mine, title: "x", agent: "scripted" },
    ...{ usage: {}, createdAt: 0, updatedAt: 0 },
  };
  const told = startOptions(row, {}, [other, join(home, "gone")]).instructions;
  expect(told).toContain('in other conversations, for your information: "opens on a map".');
  expect(told).not.toContain("shared idea");
  expect(startOptions(row, {}).instructions).not.toContain("other conversations");
});
