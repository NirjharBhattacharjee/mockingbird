import { afterAll, beforeAll } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import type { ServerMessage, ThreadVideo } from "@mockingbird/wire";
import type { StartDraft } from "../src/workspace/draft.ts";
import type { AskEngine } from "../src/workspace/engine.ts";
import type { Probe } from "../src/workspace/hand.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** What the tests of a change by hand (#384) and a change in the picture (#387) are set up with. */

const dirs: string[] = [];
const servers: Running[] = [];
const sockets: WebSocket[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-hand-")));
  dirs.push(d);
  return d;
};
/**
 * Gives the calling test file a throwaway MOCKINGBIRD_HOME, integration runs
 * too: scripts/test-home.ts leaves those on the real one for its models, and
 * these tests write and prune the home's LUTs (#574).
 */
export function ownHome() {
  const real = process.env.MOCKINGBIRD_HOME;
  let home = "";
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "mb-own-home-"));
    process.env.MOCKINGBIRD_HOME = home;
  });
  afterAll(() => {
    if (real === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = real;
    rmSync(home, { recursive: true, force: true });
  });
}

/** What a still of footage ffmpeg can't read answers: no picture, or on a computer without ffmpeg, that (#950). */
export const NO_PICTURE = Bun.which("ffmpeg") ? 404 : 501;

/** For `afterEach`: closes every socket and server a test opened, and removes its folders. */
export async function cleanup() {
  for (const s of sockets.splice(0)) s.close();
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/**
 * Waits for `check`, giving up after `ms` with the check's own code in the
 * message, so a slow wait names itself instead of showing as Bun's bare
 * per-test timeout (#499). That needs a per-test timeout longer than `ms`.
 */
export async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${check}`);
    await Bun.sleep(5);
  }
}

type Render = Extract<ServerMessage, { type: "render" }>;

/** A stand-in for the engine: each draft it's asked for, to move along, finish or fail by hand. */
function stub() {
  const asked: {
    file: string;
    dir: string;
    stopped: boolean;
    /** What stopping waits on: set it to hold a stop until the test lets it go. */
    gone?: Promise<void>;
    progress(fraction: number): void;
    finish(): void;
    fail(error: Error): void;
  }[] = [];
  const start: StartDraft = ({ file, dir, progress }) => {
    let finish = () => {};
    let fail = (_: Error) => {};
    const done = new Promise<void>((ok, no) => {
      finish = ok;
      fail = no;
    });
    const one: (typeof asked)[number] = { file, dir, progress, finish, fail, stopped: false };
    asked.push(one);
    return {
      done,
      stop: () => {
        one.stopped = true;
        return one.gone;
      },
    };
  };
  return { start, asked };
}

export const CLIP = "../../footage/a.mp4";
/** Two clips, with a text and a sound on the first and a picture over the second. */
export const FIRST = [
  { op: "add", type: "clip", path: CLIP, from: 0, to: 4 },
  { op: "add", type: "clip", path: CLIP, from: 5, to: 8, speed: 2 },
  { op: "add", type: "text", text: "A title", clip: "c1", from: 0.5, to: 1.5 },
  { op: "add", type: "insert", path: "../../assets/pic.png", clip: "c2", from: 0.25, to: 1 },
  { op: "add", type: "audio", path: "../../assets/pop.wav", clip: "c1", at: 0.5 },
];

/** A server with a project and a thread of it, a socket watching the thread, and a stand-in engine. */
export async function setup(
  o: {
    agents?: Agent[];
    first?: unknown[];
    real?: boolean;
    footage?: (f: string) => void;
    probe?: Probe;
    ask?: AskEngine;
    fixLimitMs?: number;
  } = {},
) {
  const home = temp();
  process.env.MOCKINGBIRD_PROJECTS = temp();
  const engine = stub();
  const r = await startServer({
    home,
    port: 0,
    agents: o.agents ?? [scripted()],
    ...(!o.real && { draft: engine.start }),
    ...(o.probe && { probe: o.probe }),
    ...(o.ask && { ask: o.ask }),
    fixLimitMs: o.fixLimitMs,
  });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const headers = { authorization: `Bearer ${r.token}`, "content-type": "application/json" };
  /** `body` as it is when it's a string, so a number JSON.stringify can't write can be sent. */
  const call = async (path: string, body: unknown) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const res = await fetch(base + path, { method: "POST", headers, body: text });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const folder = join(temp(), "Film");
  mkdirSync(join(folder, "footage"), { recursive: true });
  (o.footage ?? ((f) => writeFileSync(f, "not really a video")))(join(folder, "footage", "a.mp4"));
  edit(join(folder, "videos", "Film", "project.json"), o.first ?? FIRST);
  const project = (await call("/api/projects", { folder })).json.project as string;
  const thread = (await call(`/api/projects/${project}/threads`, {})).json.thread as string;
  const db = workspaceDb(home);
  const dir = db.thread(thread)?.dir ?? "";
  db.close();
  const file = join(dir, "videos", "Film", "project.json");
  const video = async () =>
    (await (await fetch(`${base}/api/threads/${thread}/video`, { headers })).json()) as ThreadVideo;

  const ws = new WebSocket(`ws://127.0.0.1:${r.port}/api/ws`, { headers } as unknown as string[]);
  sockets.push(ws);
  const got: ServerMessage[] = [];
  ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  ws.send(JSON.stringify({ type: "watch", thread }));
  await until(() => got.some((m) => m.type === "thread"));
  const renders = () => got.filter((m): m is Render => m.type === "render");
  const hand = (ops: unknown, name = "Film") =>
    call(`/api/threads/${thread}/edit`, { video: name, ops });
  const draft = (name = "Film") => call(`/api/threads/${thread}/render`, { video: name });
  return { r, home, base, call, thread, dir, file, video, got, renders, hand, draft, engine };
}

/** What a sentence for the user never has in it: a path, the edit tool's own words, or a git word. */
export const NOT_PLAIN =
  /\/|ops\[|\bset\b|commit|branch|merge|\bsha\b|worktree|repository|\bgit\b/i;
