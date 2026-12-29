import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Agent, scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import type { State } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";
import { until } from "./workspace-setup.ts";

/** What a new conversation starts with (#413): what the last one used, when that's still installed. */

const dirs: string[] = [];
const servers: Running[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-agents-")));
  dirs.push(d);
  return d;
};

// "claude" has models and efforts, and is ready only when a program of that name is on the PATH.
const PATH = process.env.PATH;
let bin: string;
beforeEach(() => {
  bin = temp();
  // git too, which making a project runs. By itself: beside it there can be a real claude, but on
  // Windows, where a link needs a permission, git has a folder of its own.
  const git = Bun.which("git") ?? "";
  if (process.platform === "win32") process.env.PATH = `${bin};${dirname(git)}`;
  else {
    symlinkSync(git, join(bin, "git"));
    process.env.PATH = bin;
  }
});
afterEach(async () => {
  process.env.PATH = PATH;
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
// On Windows, Bun.which finds a bare name only as a .exe, .cmd or .bat.
const claude = process.platform === "win32" ? "claude.cmd" : "claude";
const install = () => {
  writeFileSync(join(bin, claude), process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n");
  chmodSync(join(bin, claude), 0o755);
};
const uninstall = () => rmSync(join(bin, claude), { force: true });

/** Two agents besides the scripted one's name: Claude with choices, and a plain one. */
const agents = (): Agent[] => [
  { ...scripted(), id: "claude", name: "Claude Code" },
  { ...scripted(), id: "plain", name: "Plain agent" },
];

async function setup() {
  const home = temp();
  const r = await startServer({ home, port: 0, agents: agents() });
  servers.push(r);
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${r.port}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${r.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const project = async (name: string) => {
    const folder = join(temp(), name);
    edit(join(folder, "videos", name, "project.json"), []);
    return (await call("/api/projects", { folder })).json.project as string;
  };
  /** A new conversation, as the page asks for one: no agent named. */
  const open = async (p: string, body: object = {}) => {
    const made = await call(`/api/projects/${p}/threads`, body);
    expect(made.status).toBe(200);
    const id = made.json.thread as string;
    const state = (await call("/api/state")).json as unknown as State;
    const t = state.projects.flatMap((x) => x.threads).find((x) => x.id === id);
    return { id, agent: t?.agent, model: t?.model, effort: t?.effort };
  };
  const set = (id: string, c: object) => call(`/api/threads/${id}`, c);
  return { call, project, open, set, home };
}

test("with nothing used yet, a new conversation takes the first agent that is installed", async () => {
  // Claude isn't installed here, so it isn't the one named. Nothing is hard-coded.
  const none = await setup();
  expect((await none.open(await none.project("A"))).agent).toBe("plain");
  install();
  const some = await setup();
  expect((await some.open(await some.project("A"))).agent).toBe("claude");
});

test("a new conversation starts with the agent, model and effort the last one used", async () => {
  install();
  const { project, open, set } = await setup();
  const p = await project("A");
  const first = await open(p);
  expect(first.agent).toBe("claude");
  await set(first.id, { agent: "plain" });
  expect((await open(p)).agent).toBe("plain");

  const second = await open(p);
  await set(second.id, { agent: "claude", model: "opus", effort: "high" });
  expect(await open(p)).toMatchObject({ agent: "claude", model: "opus", effort: "high" });
  // A choice named in the request still wins over what was used last.
  expect(await open(p, { agent: "plain" })).toMatchObject({ agent: "plain", model: undefined });
});

test("a pick on an older conversation is what the next new one starts with (#570)", async () => {
  install();
  const { project, open, set } = await setup();
  const p = await project("A");
  const older = await open(p);
  await open(p); // newer, and left as it started
  await set(older.id, { agent: "claude", model: "opus", effort: "high" });
  expect(await open(p)).toMatchObject({ agent: "claude", model: "opus", effort: "high" });
  // A project with no pick of its own takes the latest anywhere.
  expect(await open(await project("B"))).toMatchObject({ agent: "claude", model: "opus" });
});

test("the project's own last choice comes first, then the latest anywhere", async () => {
  install();
  const { project, open, set } = await setup();
  const [a, b, c] = [await project("A"), await project("B"), await project("C")] as [
    string,
    string,
    string,
  ];
  await set((await open(a)).id, { agent: "claude", model: "haiku" });
  await set((await open(b)).id, { agent: "plain" });
  // C has no conversation of its own, so the latest anywhere is B's.
  expect((await open(c)).agent).toBe("plain");
  // A has one: Claude on haiku, though a conversation elsewhere is newer.
  expect(await open(a)).toMatchObject({ agent: "claude", model: "haiku" });
});

test("an agent that's no longer installed isn't taken", async () => {
  install();
  const { project, open, set, call } = await setup();
  const p = await project("A");
  await set((await open(p)).id, { agent: "plain" });
  await set((await open(p)).id, { agent: "claude", model: "opus", effort: "max" });
  uninstall();
  const state = (await call("/api/state")).json as unknown as State;
  expect(state.agents.find((x) => x.id === "claude")?.ready).toBe(false);
  // Claude was used last but is gone: the next most recent one that is installed is.
  expect(await open(p)).toMatchObject({ agent: "plain", model: undefined, effort: undefined });
});

test("a saved model or effort the agent no longer offers is left to its default", async () => {
  install();
  const { project, open, set, home } = await setup();
  const p = await project("A");
  const first = await open(p);
  await set(first.id, { agent: "claude", model: "opus", effort: "high" });
  // The API refuses a model Claude doesn't offer, so it's saved as an older version would have,
  // one that kept no picks (#570).
  const old = (id: string, c: { model?: string; effort?: string }) => {
    const db = workspaceDb(home); // closed again: Windows can't delete a folder with an open database in it
    db.changeThread(id, c);
    db.setSetting("picks", "{}");
    db.close();
  };
  old(first.id, { model: "retired" });
  expect(await open(p)).toMatchObject({ agent: "claude", model: undefined, effort: "high" });
  const second = await open(p);
  await set(second.id, { model: "opus" });
  old(second.id, { effort: "ultra" });
  expect(await open(p)).toMatchObject({ agent: "claude", model: "opus", effort: undefined });
});

// A shell script stands in for the agent; Windows runs none.
// The view doesn't wait when the version was asked for at startup and isn't asked again. That's
// checked by counting the asks, since a time limit on the view fails on a busy machine (#615).
test.skipIf(process.platform === "win32")(
  "the agents view doesn't wait for a slow agent's version the first time it's opened (#570)",
  async () => {
    const asks = join(bin, "asks");
    writeFileSync(
      join(bin, claude),
      `#!/bin/sh\necho asked >> '${asks}'\necho 'Claude Code 2.1.0'\n`,
    );
    chmodSync(join(bin, claude), 0o755);
    const { call } = await setup();
    // Asked by the engine starting, before anyone opens the view.
    await until(() => Bun.file(asks).size > 0, 10_000);
    const report = (await call("/api/agents")).json as {
      agents: { id: string; version?: string }[];
    };
    expect(report.agents.find((a) => a.id === "claude")?.version).toBe("2.1.0");
    expect(readFileSync(asks, "utf8")).toBe("asked\n");
  },
  20_000,
);
