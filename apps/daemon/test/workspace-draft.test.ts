import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import type { ServerMessage } from "@mockingbird/wire";
import { drafts, engineDraft, type StartDraft } from "../src/workspace/draft.ts";
import { copiesDone, copyOut, same } from "../src/workspace/renders.ts";

/**
 * The real way a draft is made (#384), on a stand-in for the engine: what
 * it's asked over MCP, and that nothing of it outlives it. The routes are
 * in workspace-hand.test.ts.
 */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-draft-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

type Render = Extract<ServerMessage, { type: "render" }>;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A program that answers as the engine's MCP server does, and starts a child as render starts ffmpeg. */
const FAKE = `
import { spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
const { FAKE_MODE, FAKE_LOG: log } = process.env;
// A slow one hangs, and takes a while to go. The one after it works.
const mode = FAKE_MODE === "slow" && existsSync(log) ? "ok" : FAKE_MODE;
if (mode === "slow") process.on("SIGTERM", () => setTimeout(() => process.exit(), 300));
if (mode === "deaf") process.on("SIGTERM", () => {});
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let pending = "";
let init;
for await (const chunk of Bun.stdin.stream()) {
  const lines = (pending + new TextDecoder().decode(chunk)).split("\\n");
  pending = lines.pop();
  for (const m of lines.filter(Boolean).map((l) => JSON.parse(l))) {
    if (m.method === "initialize") {
      init = m.params;
      send({ id: m.id, result: { protocolVersion: "2025-06-18", capabilities: {} } });
    }
    if (m.method !== "tools/call") continue;
    const child = spawn("sleep", ["60"], { stdio: "ignore" });
    const full = !m.params.arguments.draft;
    const out = m.params.arguments.project.replace(/\\.json$/, full ? "-render-1.mp4" : "-draft-1.mp4");
    writeFileSync(out, "");
    const { MOCKINGBIRD_HOME: home, TMPDIR: temp, MOCKINGBIRD_TURN_SAY: say } = process.env;
    const seen = { pid: process.pid, child: child.pid, init, call: m.params, home, temp, say };
    writeFileSync(log, JSON.stringify({ ...seen, cwd: process.cwd(), argv: process.argv.slice(2) }));
    const progressToken = m.params._meta.progressToken;
    for (const progress of [1, 2]) {
      send({ method: "notifications/progress", params: { progressToken, progress, total: 4 } });
    }
    const text = "ffmpeg couldn't render it";
    if (mode === "ok") {
      // A full render is finished, with its moov box, so it's found and copied out.
      writeFileSync(out, full ? Buffer.from([0, 0, 0, 8, ...Buffer.from("moov")]) : "a video");
      send({ id: m.id, result: { content: [{ type: "text", text: out }] } });
    }
    if (mode === "fails") {
      rmSync(out);
      send({ id: m.id, result: { content: [{ type: "text", text }], isError: true } });
    }
    if (mode === "dies") process.exit(1);
  }
}
`;

/** The real way a draft is made, on the stand-in program: what it was asked, and what's left of it after. */
async function faked(mode: string, busy = false, project?: string) {
  const dir = temp();
  const file = join(dir, "videos", "Film", "project.json");
  edit(file, []);
  const program = join(temp(), "engine.js");
  writeFileSync(program, FAKE);
  const log = join(dirname(program), "log.json");
  const got: ServerMessage[] = [];
  const making = drafts(
    {
      servers: {
        mockingbird: {
          command: process.execPath,
          args: [program, "mcp"],
          env: { MOCKINGBIRD_HOME: "/the/home", FAKE_MODE: mode, FAKE_LOG: log },
        },
      },
      publish: (_, m) => got.push(m),
      tell: () => {},
      projectDir: () => project,
      running: () => busy,
    },
    engineDraft,
  );
  // Two finished drafts from before: an MP4 is finished once it has its moov box.
  for (const n of [5, 6]) {
    const old = join(dirname(file), `project-draft-${n}.mp4`);
    writeFileSync(old, Buffer.from([0, 0, 0, 8, ...Buffer.from("moov")]));
    utimesSync(old, n, n);
  }
  making.start(
    "t1",
    dir,
    { name: "Film", file },
    project === undefined ? undefined : { project: "p1" },
  );
  await until(() => existsSync(log) && readFileSync(log, "utf8").endsWith("}"));
  const seen = JSON.parse(readFileSync(log, "utf8"));
  const left = () => readdirSync(dirname(file)).sort();
  const gone = () => until(() => !alive(seen.pid) && !alive(seen.child) && !existsSync(seen.temp));
  return { dir, file, got: got as Render[], making, seen, left, gone };
}

test.skipIf(process.platform === "win32")(
  "a draft is the engine's render tool, called as an agent would, and nothing of it is left",
  async () => {
    const { dir, file, got, making, seen, left, gone } = await faked("ok");
    await until(() => got.some((m) => m.done));
    const about = { type: "render", thread: "t1", video: "Film" } as const;
    expect(got).toEqual([about, { ...about, fraction: 0.25 }, { ...about, done: true }]);
    expect(seen.call).toEqual({
      name: "render",
      arguments: { project: file, draft: true },
      _meta: { progressToken: "draft" },
    });
    // Without the capability the engine never asks this client to approve a look.
    expect(seen.init.capabilities).toEqual({});
    expect([seen.argv, seen.cwd, seen.home]).toEqual([["mcp"], dir, "/the/home"]);
    // The page may say already that this one waits, so it's told when it never has to (#1360).
    expect(seen.say).toBe("1");
    await gone();
    expect(left()).toEqual(["project-draft-1.mp4", "project-draft-6.mp4", "project.json"]);
    expect(making.rendering("t1")).toBeUndefined();
  },
);

test.skipIf(process.platform === "win32")(
  "closing kills a draft's engine and what it started, and clears what they left",
  async () => {
    const { dir, file, got, making, seen, left, gone } = await faked("hang");
    await until(() => making.rendering("t1")?.fraction === 0.5);
    expect([alive(seen.pid), alive(seen.child), left().length]).toEqual([true, true, 4]);
    await making.close();
    expect(alive(seen.pid)).toBe(false);
    await gone();
    expect(left()).toEqual(["project-draft-5.mp4", "project-draft-6.mp4", "project.json"]);
    expect(got.some((m) => m.done)).toBe(false);
    // Nothing starts once it's closing: there'd be nobody left to end it.
    const said = got.length;
    making.start("t1", dir, { name: "Film", file });
    expect([making.rendering("t1"), got.length]).toEqual([undefined, said]);
  },
);

test.skipIf(process.platform === "win32")(
  "closing takes down an engine that doesn't listen too",
  async () => {
    const { making, seen, left, gone } = await faked("deaf");
    await until(() => making.rendering("t1")?.fraction === 0.5);
    await making.close();
    expect(alive(seen.pid)).toBe(false);
    await gone();
    expect(left()).toEqual(["project-draft-5.mp4", "project-draft-6.mp4", "project.json"]);
  },
);

test.skipIf(process.platform === "win32")(
  "a draft asked for while a stopped one is still going keeps its own file",
  async () => {
    const { dir, file, got, making, left } = await faked("slow");
    const stopped = making.stop("t1", true);
    making.start("t1", dir, { name: "Film", file });
    await until(() => got.filter((m) => m.done).length === 2);
    await stopped;
    expect(got.at(-1)).toEqual({ type: "render", thread: "t1", video: "Film", done: true });
    expect(left()).toContain("project-draft-1.mp4");
  },
);

test.skipIf(process.platform === "win32")(
  "stopping a thread's draft says it's done, and leaves a render made before it alone",
  async () => {
    const { got, making, file, seen, left, gone } = await faked("hang");
    await until(() => making.rendering("t1")?.fraction === 0.5);
    // What an agent rendered earlier isn't this draft's to clear. Its own claimed name is.
    expect(left()).toEqual([
      "project-draft-1.mp4",
      "project-draft-5.mp4",
      "project-draft-6.mp4",
      "project.json",
    ]);
    writeFileSync(join(dirname(file), "project-render-1.mp4"), "the agent's");
    await making.stop("t1");
    expect(got.at(-1)).toEqual({ type: "render", thread: "t1", video: "Film", done: true });
    expect(making.rendering("t1")).toBeUndefined();
    await gone();
    expect(left()).toEqual([
      "project-draft-5.mp4",
      "project-draft-6.mp4",
      "project-render-1.mp4",
      "project.json",
    ]);
    expect(alive(seen.pid)).toBe(false);
    await making.stop("t1"); // nothing to stop is fine
  },
);

test.skipIf(process.platform === "win32")(
  "an engine that refuses or dies ends the draft with a sentence",
  async () => {
    const refused = await faked("fails");
    await until(() => refused.got.some((m) => m.done));
    expect(refused.got.at(-1)?.error).toMatch(/^The preview couldn't be made/);
    const died = await faked("dies");
    await until(() => died.got.some((m) => m.done));
    expect(died.got.at(-1)?.error).toBe(
      "The preview stopped before it was finished. Try it again.",
    );
    for (const one of [refused, died]) {
      await one.gone();
      expect(one.left()).toEqual(["project-draft-5.mp4", "project-draft-6.mp4", "project.json"]);
    }
  },
);

test.skipIf(process.platform === "win32")(
  "a finished draft leaves older previews alone while the agent's turn runs there",
  async () => {
    const busy = await faked("ok", true);
    await until(() => busy.got.some((m) => m.done));
    await busy.gone();
    expect(busy.left()).toContain("project-draft-5.mp4");
  },
);

test.skipIf(process.platform === "win32")(
  "the full video is the render tool without draft, and a copy goes to the project's renders (#427)",
  async () => {
    const project = temp();
    const { file, got, making, seen, left, gone } = await faked("ok", false, project);
    await until(() => got.some((m) => m.done));
    expect(seen.call.arguments).toEqual({ project: file });
    const about = { type: "render", thread: "t1", video: "Film", full: true } as const;
    expect(got).toEqual([about, { ...about, fraction: 0.25 }, { ...about, done: true }]);
    await gone();
    expect(left()).toContain("project-render-1.mp4");
    // The copy doesn't hold the server, so it can end after the render says it's done.
    await copiesDone();
    expect(readdirSync(join(project, "renders"))).toEqual(["Film.mp4"]);
    expect(making.rendering("t1")).toBeUndefined();
  },
);

test.skipIf(process.platform === "win32")(
  "a full video the engine refuses says so, leaves nothing, and copies nothing (#427)",
  async () => {
    const project = temp();
    const refused = await faked("fails", false, project);
    await until(() => refused.got.some((m) => m.done));
    expect(refused.got.at(-1)?.error).toMatch(/^The full video couldn't be made/);
    await refused.gone();
    expect(refused.left()).not.toContain("project-render-1.mp4");
    expect(existsSync(join(project, "renders"))).toBe(false);
  },
);

test.skipIf(process.platform === "win32")(
  "a stopped full video clears the render it claimed",
  async () => {
    const { making, left, gone } = await faked("hang", false, temp());
    await until(() => making.rendering("t1")?.fraction === 0.5);
    expect(making.rendering("t1")).toEqual({ video: "Film", fraction: 0.5, full: true });
    expect(left()).toContain("project-render-1.mp4");
    await making.stop("t1");
    await gone();
    expect(left()).not.toContain("project-render-1.mp4");
  },
);

/** A finished MP4: its moov box, then `tail`, so two of the same length can differ. */
const mp4 = (tail: string) =>
  Buffer.from([0, 0, 0, 8, ...Buffer.from("moov"), ...Buffer.from(tail)]);

test("a full video is copied to the folder the project is in when it finishes, and the library is told (#427)", async () => {
  const dir = temp();
  const was = join(temp(), "gone");
  const now = temp();
  const file = join(dir, "videos", "Film", "project.json");
  const told: ServerMessage[] = [];
  let home = was;
  let finish: (() => void) | undefined;
  const start: StartDraft = () => ({
    done: new Promise<void>((r) => {
      finish = r;
    }),
    stop() {},
  });
  const making = drafts(
    {
      servers: { mockingbird: { command: "x" } },
      publish: () => {},
      tell: (m) => told.push(m),
      projectDir: () => home,
      running: () => false,
    },
    start,
  );
  edit(file, []);
  making.start("t1", dir, { name: "Film", file }, { project: "p1" });
  await until(() => finish !== undefined);
  writeFileSync(join(dirname(file), "project-render-1.mp4"), mp4("a"));
  // The project's folder moved while the video was made.
  home = now;
  finish?.();
  await until(() => making.rendering("t1") === undefined);
  // The copy doesn't hold the server, so it can still be writing once the render is done (#491).
  await copiesDone();
  expect(readdirSync(join(now, "renders"))).toEqual(["Film.mp4"]);
  expect(told).toEqual([{ type: "library", project: "p1" }]);
});

test("two renders of one size and time are both copied, and a copy is still its own source's (#427)", async () => {
  const dir = temp();
  const project = temp();
  const at = new Date(1_700_000_000_000);
  for (const [name, tail] of [
    ["a/project-render-1.mp4", "aa"],
    ["b/project-render-1.mp4", "bb"],
  ] as const) {
    const path = join(dir, "videos", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, mp4(tail));
    utimesSync(path, at, at);
  }
  expect(await copyOut(dir, project)).toBe(true);
  expect(readdirSync(join(project, "renders")).sort()).toEqual(["a.mp4", "b.mp4"]);
  // Nothing new the second time: each copy matches its own source.
  expect(await copyOut(dir, project)).toBe(false);
  const found = (name: string, path: string) => ({ name, path, at: at.getTime(), bytes: 14 });
  const own = found("a", join(project, "renders", "a.mp4"));
  expect(same(own, found("x", join(dir, "videos", "a", "project-render-1.mp4")))).toBe(true);
  expect(same(own, found("x", join(dir, "videos", "b", "project-render-1.mp4")))).toBe(false);
});

test("a project that can't be read back after a change gets no draft, and nothing throws (#569)", () => {
  const dir = temp();
  const file = join(dir, "videos", "Film", "project.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "{ not json");
  let started = false;
  const making = drafts(
    {
      servers: { mockingbird: { command: "x" } },
      publish: () => {},
      tell: () => {},
      projectDir: () => undefined,
      running: () => false,
    },
    () => {
      started = true;
      return { done: Promise.resolve(), stop() {} };
    },
  );
  making.after("t1", dir, { name: "Film", file });
  expect(started).toBe(false);
  expect(making.rendering("t1")).toBeUndefined();
});
