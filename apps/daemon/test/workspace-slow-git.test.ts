import { afterAll, beforeAll, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { git, saveVersion } from "@mockingbird/versions";
import type { ThreadVideo } from "@mockingbird/wire";
import { LIMIT_MS, REST_MS } from "../src/workspace/history.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** One git that hangs doesn't freeze the workspace (#1092). */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-slow-")));
let server: Running;
let project = "";
const log = spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  server = await startServer({ home: join(root, "home"), port: 0, agents: [scripted()] });
  project = (await post("/api/projects", { name: "Film" })).project ?? "";
}, 60_000);
afterAll(async () => {
  setSystemTime();
  log.mockRestore();
  await server.stop();
  // Windows keeps the folder while the hook still sleeps in it, some 6 s after git was given
  // up on, and Bun's rmSync ignores its own maxRetries.
  for (let left = 60; ; left--) {
    try {
      return rmSync(root, { recursive: true, force: true });
    } catch (e) {
      if (!left) throw e;
      await Bun.sleep(250);
    }
  }
}, 60_000);

const ask = (path: string, body?: object) =>
  fetch(`http://127.0.0.1:${server.port}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${server.token}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
const post = async (path: string, body: object) =>
  (await (await ask(path, body)).json()) as { project?: string; thread?: string };

/** A new thread with a version of its own that no page has asked for yet. */
async function thread() {
  const id = (await post(`/api/projects/${project}/threads`, {})).thread ?? "";
  const db = workspaceDb(join(root, "home"));
  const dir = db.thread(id)?.dir ?? "";
  db.close();
  edit(join(dir, "videos", "Film", "project.json"), [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 },
  ]);
  saveVersion(dir);
  const video = async () => {
    const from = performance.now();
    const res = await ask(`/api/threads/${id}/video`);
    const body = (await res.json()) as ThreadVideo & { error?: string };
    return { status: res.status, ms: performance.now() - from, body };
  };
  return { id, dir, video };
}

/** The answer once git is well again and the rest is over: whole, with nothing half read kept. */
async function recovers(video: Awaited<ReturnType<typeof thread>>["video"]) {
  setSystemTime(new Date(Date.now() + REST_MS + 1000));
  const { status, body } = await video();
  expect(status).toBe(200);
  expect(body.canKeep).toBe(true);
  expect(body.versions.length).toBeGreaterThan(1);
  expect(body.versions[0]?.changes[0]?.text).toStartWith("Clip 1 added");
  expect(body.against?.[0]?.text).toStartWith("Clip 1 added");
}

test("a hanging git: the video says so in time, the rest works, and it's read again after", async () => {
  const { id, dir, video } = await thread();
  // Real git, stuck in a program it runs and waits for.
  const hook = join(root, "hook.sh");
  writeFileSync(hook, "#!/bin/sh\nsleep 16\n");
  chmodSync(hook, 0o755);
  git(dir, ["config", "core.fsmonitor", hook.replaceAll("\\", "/")]);
  const first = await video();
  expect(first.status).toBe(503);
  expect(first.ms).toBeLessThan(LIMIT_MS + 3000);
  expect(first.body.error).toBe(
    "This video's versions took too long to read. Nothing is lost. Try again in half a minute.",
  );
  expect((await ask("/api/state")).status).toBe(200);
  // Asked again too soon: answered at once, its pictures too, with git left alone.
  const again = await video();
  expect(again.status).toBe(503);
  const frame = `/api/threads/${id}/frame?v=abcd&file=videos/Film/project.json&at=0&w=320`;
  expect((await ask(frame)).status).toBe(503);
  expect(again.ms).toBeLessThan(1000);
  expect(
    log.mock.calls.filter((c) => /git .*status.* was given up/.test(String(c[0]))),
  ).toHaveLength(1);
  git(dir, ["config", "--unset", "core.fsmonitor"]);
  await recovers(video);
}, 60_000);

// A git of its own on the PATH, which Windows would need a program for.
describe.skipIf(process.platform === "win32")("a stand-in git", () => {
  /** `git` runs this line before the real one, for as long as it's in use. */
  function standIn(name: string, first: string) {
    const bin = join(root, name);
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), `#!/bin/sh\n${first}\nexec "${Bun.which("git")}" "$@"\n`, {
      mode: 0o755,
    });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    return {
      [Symbol.dispose]() {
        process.env.PATH = path;
      },
    };
  }

  test("one that hangs partway: a version's changes aren't kept as none", async () => {
    const { video } = await thread();
    {
      using _ = standIn("hangs", 'case "$*" in *cat-file*) sleep 14; exit 1;; esac');
      expect((await video()).status).toBe(503);
    }
    await recovers(video);
  }, 60_000);

  test("one that's slow and finishes is waited for, longer than one run may take", async () => {
    const { video } = await thread();
    using _ = standIn("slow", "sleep 1");
    const { status, ms, body } = await video();
    expect(status).toBe(200);
    expect(ms).toBeGreaterThan(LIMIT_MS);
    expect(body.versions[0]?.changes[0]?.text).toStartWith("Clip 1 added");
  }, 60_000);
});
