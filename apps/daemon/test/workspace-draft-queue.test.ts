import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import type { ServerMessage } from "@mockingbird/wire";
import { drafts, type StartDraft } from "../src/workspace/draft.ts";
import { cleanup, setup } from "./workspace-setup.ts";

afterEach(cleanup);

/** A change made by hand while the full video is made waits for it, and Stop ends it (#567). */

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

/** Drafts on a stand-in engine: each start is listed, finished with `finish`, and says whether it was stopped. */
function made() {
  type Started = Pick<Parameters<StartDraft>[0], "progress" | "waiting">;
  const started: (Started & { full: boolean; finish(): void; stopped: boolean })[] = [];
  const start: StartDraft = ({ full, progress, waiting }) => {
    const one = { full: !!full, progress, waiting, finish: () => {}, stopped: false };
    started.push(one);
    return {
      done: new Promise<void>((r) => {
        one.finish = r;
      }),
      stop() {
        one.stopped = true;
      },
    };
  };
  const said: Extract<ServerMessage, { type: "render" }>[] = [];
  const making = drafts(
    {
      servers: { mockingbird: { command: "x" } },
      publish: (_, m) => m.type === "render" && said.push(m),
      tell: () => {},
      projectDir: () => undefined,
      running: () => false,
    },
    start,
  );
  return { started, said, making };
}

const video = { name: "Film", file: "/nowhere/project.json" };

test("a change made by hand doesn't stop the full video: its preview waits, and the page is told", async () => {
  const { started, said, making } = made();
  making.start("t1", "/nowhere", video, { project: "p1" });
  await until(() => started.length === 1);
  making.start("t1", "/nowhere", video);
  making.start("t1", "/nowhere", video); // a second change: still one preview waiting
  await Bun.sleep(20);
  expect(started).toHaveLength(1);
  expect(started[0]?.stopped).toBe(false);
  expect(making.rendering("t1")).toEqual({ video: "Film", full: true, queued: true });
  expect(said.at(-1)).toMatchObject({ full: true, queued: true });
  started[0]?.finish();
  await until(() => started.length === 2);
  expect(started[1]?.full).toBe(false);
  expect(making.rendering("t1")).toEqual({ video: "Film" });
  started[1]?.finish();
  await until(() => making.rendering("t1") === undefined);
  expect(started).toHaveLength(2);
});

test("Stop ends the full video, and the preview waiting for it starts", async () => {
  const { started, said, making } = made();
  making.start("t1", "/nowhere", video, { project: "p1" });
  await until(() => started.length === 1);
  making.start("t1", "/nowhere", video);
  await making.stop("t1", true);
  expect(started[0]?.stopped).toBe(true);
  expect(said).toContainEqual({ type: "render", thread: "t1", video: "Film", done: true });
  await until(() => started.length === 2);
  expect(started[1]?.full).toBe(false);
});

test("an agent's turn starting drops the waiting preview with the full video", async () => {
  const { started, making } = made();
  making.start("t1", "/nowhere", video, { project: "p1" });
  await until(() => started.length === 1);
  making.start("t1", "/nowhere", video);
  await making.stop("t1");
  await Bun.sleep(20);
  expect(started).toHaveLength(1);
  expect(making.rendering("t1")).toBeUndefined();
});

test("a change that leaves no clips drops the waiting preview, and the full video goes on", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-queue-"));
  try {
    const file = join(dir, "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: join(dir, "a.mp4"), from: 0, to: 5 }]);
    const film = { name: "Film", file };
    const { started, said, making } = made();
    making.start("t1", dir, film, { project: "p1" });
    await until(() => started.length === 1);
    making.after("t1", dir, film);
    expect(making.rendering("t1")).toEqual({ video: "Film", full: true, queued: true });
    edit(file, [{ op: "remove", id: "c1" }]);
    making.after("t1", dir, film);
    expect(started[0]?.stopped).toBe(false);
    expect(making.rendering("t1")).toEqual({ video: "Film", full: true });
    expect(said.at(-1)).toEqual({ type: "render", thread: "t1", video: "Film", full: true });
    started[0]?.finish();
    await until(() => making.rendering("t1") === undefined);
    expect(started).toHaveLength(1);
    // With no full video on its way, it stops the preview, as before.
    making.start("t1", dir, film);
    await until(() => started.length === 2);
    making.after("t1", dir, film);
    expect(started[1]?.stopped).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a draft waiting for another video says so until it's under way (#1360)", async () => {
  const { started, said, making } = made();
  making.start("t1", "/nowhere", video);
  await until(() => started.length === 1);
  const about = { type: "render", thread: "t1", video: "Film" } as const;
  started[0]?.waiting?.(true);
  started[0]?.waiting?.(true); // the engine says it again every half a minute
  expect(said).toEqual([about, { ...about, waiting: true }]);
  // A page opened now is told too.
  expect(making.rendering("t1")).toEqual({ video: "Film", waiting: true });
  // Before its first fraction, which can be a minute later: a 4K source is made small first.
  started[0]?.waiting?.(false);
  expect(said.slice(2)).toEqual([about]);
  started[0]?.progress(0.1);
  expect(said.at(-1)).toEqual({ ...about, fraction: 0.1 });
  expect(making.rendering("t1")).toEqual({ video: "Film", fraction: 0.1 });
  started[0]?.finish();
  await until(() => making.rendering("t1") === undefined);
});

test("through the routes: a change during the full video waits, and stop-render ends it", async () => {
  const { call, thread, hand, video, engine } = await setup();
  await call(`/api/threads/${thread}/render`, { video: "Film", full: true });
  await until(() => engine.asked.length === 1);
  expect((await hand([{ op: "trim", id: "c1", from: 1 }])).status).toBe(200);
  await Bun.sleep(20);
  expect(engine.asked.map((a) => a.stopped)).toEqual([false]);
  expect((await video()).rendering).toEqual({ video: "Film", full: true, queued: true });
  expect((await call(`/api/threads/${thread}/stop-render`, {})).status).toBe(200);
  await until(() => engine.asked.length === 2);
  expect(engine.asked.map((a) => a.stopped)).toEqual([true, false]);
  expect((await video()).rendering).toEqual({ video: "Film" });
});
