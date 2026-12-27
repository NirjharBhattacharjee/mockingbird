import { afterEach, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Agent, acp, type Script, type StartOptions, scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import { apply, type Item, type ServerMessage, type State } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

const dirs: string[] = [];
const servers: Running[] = [];
const sockets: WebSocket[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-server-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start(o: { agents?: Agent[]; home?: string; page?: string } = {}) {
  const home = o.home ?? temp();
  const r = await startServer({ home, port: 0, agents: o.agents ?? [scripted()], page: o.page });
  servers.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${r.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  return { r, home, base, call };
}

/** A project folder with one video in it, added through the API. */
async function project(call: Awaited<ReturnType<typeof start>>["call"]) {
  const folder = join(temp(), "Film");
  edit(join(folder, "videos", "Film", "project.json"), []);
  const made = await call("/api/projects", { folder });
  expect(made.status).toBe(200);
  return made.json.project as string;
}

/** A socket that keeps every message it gets. */
async function socket(r: Running, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${r.port}/api/ws`, {
    headers: { authorization: `Bearer ${r.token}`, ...headers },
  } as unknown as string[]);
  sockets.push(ws);
  const got: ServerMessage[] = [];
  ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  const watch = (thread: string) => ws.send(JSON.stringify({ type: "watch", thread }));
  const items = (thread: string) => got.reduce<Item[]>((all, m) => apply(all, thread, m), []);
  const state = () => (got.findLast((m) => m.type === "state") as { state: State }).state;
  return { ws, got, watch, items, state };
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

const ended = (items: Item[]) => items.some((i) => i.kind === "end");

// The restart test takes 1-4 s on a Windows runner, and has run past 27 s on a slow one (#653).
// The ACP test takes 1-2 s there, and has run past 23 s (#670).
const SLOW_RUNNER_MS = 30_000;

test("every request needs the token, from this computer's own address", async () => {
  const page = temp();
  writeFileSync(join(page, "index.html"), "<p>the page</p>");
  const { r, base } = await start({ page });
  const none = await fetch(`${base}/api/state`);
  expect(none.status).toBe(403);
  expect(await none.text()).toEndWith("If it isn't running, run mockingbird workspace again.");
  expect(none.headers.get("cache-control")).toBe("no-store");

  const rebound = await fetch(`${base}/api/state`, {
    headers: { host: `evil.example:${r.port}`, authorization: `Bearer ${r.token}` },
  });
  expect(rebound.status).toBe(403);

  // The link's token becomes a cookie, and the address loses it.
  const link = await fetch(`${base}/videos?token=${r.token}&x=1`, { redirect: "manual" });
  expect(link.status).toBe(302);
  expect(link.headers.get("location")).toBe("/videos?x=1");
  const cookie = link.headers.get("set-cookie") ?? "";
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  expect(cookie).toContain("Path=/");
  // A link from an earlier start says how to open the workspace again (#414).
  const wrong = await fetch(`${base}/?token=nope`, { redirect: "manual" });
  expect(wrong.status).toBe(403);
  expect(await wrong.text()).toEndWith("If it isn't running, run mockingbird workspace again.");

  const withCookie = await fetch(`${base}/videos`, {
    headers: { cookie: cookie.split(";")[0] ?? "" },
  });
  expect(withCookie.status).toBe(200);
  expect(await withCookie.text()).toBe("<p>the page</p>");
  const csp = withCookie.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain(`connect-src 'self' ws://127.0.0.1:${r.port}`);
  expect(withCookie.headers.get("x-content-type-options")).toBe("nosniff");
  expect(withCookie.headers.get("referrer-policy")).toBe("no-referrer");

  // A change has to say it's JSON, which a form on another site can't.
  const form = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${r.token}`, "content-type": "text/plain" },
    body: JSON.stringify({ name: "x" }),
  });
  expect(form.status).toBe(415);

  // Another site's page, in a browser that holds the cookie, names itself in Origin.
  const foreign = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${r.token}`,
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({ name: "x" }),
  });
  expect(foreign.status).toBe(403);

  // A page with no index.html says how to build it.
  const { base: bare, r: r2 } = await start({ page: temp() });
  const unbuilt = await fetch(`${bare}/`, { headers: { authorization: `Bearer ${r2.token}` } });
  expect(await unbuilt.text()).toContain("bun run build:web");
});

test("a project made by name goes where new projects are kept", async () => {
  const projects = temp();
  process.env.MOCKINGBIRD_PROJECTS = projects;
  try {
    const { call } = await start();
    expect((await call("/api/projects", { name: "My film" })).status).toBe(200);
    const state = (await call("/api/state")).json as unknown as State;
    expect(state.projects.map((p) => p.dir)).toEqual([join(projects, "My film")]);
  } finally {
    delete process.env.MOCKINGBIRD_PROJECTS;
  }
});

test("opening an archived project's folder again brings it back", async () => {
  const { call } = await start();
  const folder = join(temp(), "Film");
  edit(join(folder, "videos", "Film", "project.json"), []);
  const id = (await call("/api/projects", { folder })).json.project as string;
  const archived = async () =>
    ((await call("/api/state")).json as unknown as State).projects.find((p) => p.id === id)
      ?.archived;
  expect((await call(`/api/projects/${id}`, { archived: true })).status).toBe(200);
  expect(await archived()).toBe(true);
  expect((await call("/api/projects", { folder })).json.project).toBe(id);
  expect(await archived()).toBe(false);
});

test("a folder that's already open says so, and a copy of one is a project of its own (#410)", async () => {
  const { call } = await start();
  const folder = join(temp(), "Film");
  edit(join(folder, "videos", "Film", "project.json"), []);
  const first = await call("/api/projects", { folder });
  expect(first.json).toEqual({ project: first.json.project });
  const id = first.json.project as string;
  expect((await call("/api/projects", { folder })).json).toEqual({ project: id, already: true });
  expect((await call("/api/projects", { folder: join(folder, "videos") })).json).toEqual({
    project: id,
    already: true,
  });
  const copy = join(dirname(folder), "Film copy");
  cpSync(folder, copy, { recursive: true });
  const other = (await call("/api/projects", { folder: copy })).json;
  expect(other.project).not.toBe(id);
  expect(other.already).toBeUndefined();
  const state = (await call("/api/state")).json as unknown as State;
  expect(state.projects.map((p) => p.name)).toEqual(["Film copy", "Film"]);
});

test("new threads are numbered until their first message names them (#410)", async () => {
  const { r, call } = await start();
  const projectId = await project(call);
  const one = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  await call(`/api/projects/${projectId}/threads`, {});
  const titles = async () =>
    ((await call("/api/state")).json as unknown as State).projects[0]?.threads.map((t) => t.title);
  expect(await titles()).toEqual(["New thread 2", "New thread 1"]);
  const s = await socket(r);
  s.watch(one);
  await call(`/api/threads/${one}/send`, { text: "tighten the intro" });
  await until(() => ended(s.items(one)));
  expect(await titles()).toEqual(["tighten the intro", "New thread 2"]);
});

test("a page watching again after reconnecting opens nothing (#442)", async () => {
  const { r, call } = await start();
  const projectId = await project(call);
  const a = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  const b = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  const s = await socket(r);
  const opened = (id: string) => s.state().projects[0]?.threads.find((t) => t.id === id)?.openedAt;
  s.watch(a);
  s.watch(b);
  await until(() => s.got.filter((m) => m.type === "thread").length === 2);
  s.ws.send(JSON.stringify({ type: "watch", thread: a, again: true }));
  await until(() => s.got.filter((m) => m.type === "thread").length === 3);
  await call(`/api/threads/${b}`, { title: "B" }); // a change, so the state is sent again
  await until(() => opened(b) !== undefined);
  expect(opened(b) ?? 0).toBeGreaterThan(opened(a) ?? 0);
});

test("deleting a thread is refused while it works, then takes its folder and conversation (#410)", async () => {
  const long: Script = () =>
    Array.from({ length: 200 }, () => ({ type: "text" as const, id: "t", delta: "." }));
  const { r, call, home } = await start({ agents: [scripted(long, { delay: 10 })] });
  const projectId = await project(call);
  const thread = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  const s = await socket(r);
  s.watch(thread);
  await call(`/api/threads/${thread}/send`, { text: "go" });
  const busy = await call(`/api/threads/${thread}/delete`, {});
  expect(busy).toEqual({
    status: 409,
    json: { error: "Stop the agent before deleting this thread." },
  });
  await call(`/api/threads/${thread}/stop`, {});
  await until(() => ended(s.items(thread)));
  const ws = workspaceDb(home);
  const { dir } = ws.thread(thread) ?? { dir: "" };
  ws.close();
  expect(existsSync(dir)).toBe(true);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
  expect(existsSync(dir)).toBe(false);
  const state = (await call("/api/state")).json as unknown as State;
  expect(state.projects[0]?.threads).toEqual([]);
  expect(existsSync(state.projects[0]?.videos[0]?.file ?? "")).toBe(true);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(404);
});

test("a WebSocket from another site is refused", async () => {
  const { r } = await start();
  await expect(socket(r, { origin: "http://evil.example" })).rejects.toBeDefined();
  await expect(socket(r, { authorization: "Bearer nope" })).rejects.toBeDefined();
  const own = await socket(r, { origin: `http://127.0.0.1:${r.port}` });
  await until(() => own.got.length > 0);
  expect(own.got[0]?.type).toBe("state");
});

test("a turn shows on the socket: the message, text from deltas, a tool, the end", async () => {
  const { r, call } = await start();
  const projectId = await project(call);
  const made = await call(`/api/projects/${projectId}/threads`, {});
  const thread = made.json.thread as string;
  expect(thread).toMatch(/^t-[0-9a-f]{8}$/);
  const s = await socket(r);
  s.watch(thread);
  await until(() => s.got.some((m) => m.type === "thread"));
  expect((await call(`/api/threads/${thread}/send`, { text: "tighten the intro" })).status).toBe(
    200,
  );
  await until(() => ended(s.items(thread)));
  expect(s.items(thread).map(({ at: _, ...i }) => i)).toEqual([
    { id: "1/user", kind: "user", text: "tighten the intro" },
    { id: "1:t1", kind: "text", text: "Looking at the project." },
    {
      id: "1:u1",
      kind: "tool",
      name: "edit",
      state: "done",
      input: { ops: [] },
      output: "1 clip, 4.0s",
    },
    { id: "1:t2", kind: "text", text: "Done: tighten the intro" },
    { id: "1/end", kind: "end", reason: "finished" },
  ]);
  expect(s.got.some((m) => m.type === "delta")).toBe(true);
  const tool = s.got.filter((m) => m.type === "item" && m.item.kind === "tool");
  expect(tool.map((m) => m.type === "item" && m.item.kind === "tool" && m.item.state)).toEqual([
    "running",
    "done",
  ]);
  await until(() => s.state().projects[0]?.threads[0]?.running === false);
  const p = s.state().projects[0];
  expect(p?.videos.map((v) => v.name)).toEqual(["Film"]);
  expect(p?.threads[0]).toMatchObject({ title: "tighten the intro", agent: "scripted" });
  // A page that watches after the turn gets the same conversation from the database.
  const late = await socket(r);
  late.watch(thread);
  await until(() => late.got.some((m) => m.type === "thread"));
  expect(late.items(thread)).toEqual(s.items(thread));
});

test("a page that reconnects mid-turn ends with the same items as one that didn't", async () => {
  const long: Script = () =>
    Array.from({ length: 30 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { r, call } = await start({ agents: [scripted(long, { delay: 10 })] });
  const thread = (await call(`/api/projects/${await project(call)}/threads`, {})).json
    .thread as string;
  const steady = await socket(r);
  steady.watch(thread);
  const first = await socket(r);
  first.watch(thread);
  await call(`/api/threads/${thread}/send`, { text: "go" });
  await until(() => first.got.some((m) => m.type === "delta"));
  first.ws.close();
  await Bun.sleep(60);
  const again = await socket(r);
  again.watch(thread);
  await until(() => ended(steady.items(thread)) && ended(again.items(thread)));
  expect(again.items(thread)).toEqual(steady.items(thread));
  const text = steady.items(thread).find((i) => i.kind === "text");
  expect(text?.kind === "text" && text.text).toBe(
    Array.from({ length: 30 }, (_, i) => `${i} `).join(""),
  );
});

test("watching another thread stops the first one's messages", async () => {
  const { r, call } = await start();
  const projectId = await project(call);
  const a = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  const b = (await call(`/api/projects/${projectId}/threads`, {})).json.thread as string;
  const s = await socket(r);
  s.watch(a);
  s.ws.send(JSON.stringify({ type: "unwatch", thread: a }));
  s.watch(b);
  await until(() => s.got.filter((m) => m.type === "thread").length === 2);
  await call(`/api/threads/${a}/send`, { text: "one" });
  await call(`/api/threads/${b}/send`, { text: "two" });
  await until(() => ended(s.items(b)));
  await until(() => s.state().projects[0]?.threads.every((t) => !t.running) ?? false);
  // Every message about one thread but its snapshot, which `watch` asked for.
  expect(s.got.some((m) => "thread" in m && m.type !== "thread" && m.thread === a)).toBe(false);
});

test("a question waits for the user, and the answer carries the turn on", async () => {
  const asks: Script = function* (_turn, _n, answers) {
    yield { type: "question", id: "q1", title: "Use this look?", tool: "look", input: { x: 1 } };
    yield { type: "text", id: "t", delta: answers[0]?.allow ? "using it" : "skipped" };
  };
  const { r, call } = await start({ agents: [scripted(asks)] });
  const thread = (await call(`/api/projects/${await project(call)}/threads`, {})).json
    .thread as string;
  const s = await socket(r);
  s.watch(thread);
  await call(`/api/threads/${thread}/send`, { text: "make it" });
  await until(() => s.state().projects[0]?.threads[0]?.waiting === true);
  expect((await call(`/api/threads/${thread}/send`, { text: "again" })).status).toBe(409);
  const answered = await call(`/api/threads/${thread}/answer`, {
    question: "1:q1",
    answer: { allow: true },
  });
  expect(answered.status).toBe(200);
  await until(() => ended(s.items(thread)));
  const items = s.items(thread);
  expect(items.find((i) => i.kind === "question")).toMatchObject({ answer: { allow: true } });
  expect(items.find((i) => i.kind === "text")).toMatchObject({ text: "using it" });
  const twice = await call(`/api/threads/${thread}/answer`, {
    question: "1:q1",
    answer: { allow: true },
  });
  expect(twice.status).toBe(409);
  expect(typeof twice.json.error).toBe("string");
});

test("stop ends a turn as stopped, and a second send while one runs is refused", async () => {
  const long: Script = () =>
    Array.from({ length: 200 }, () => ({ type: "text" as const, id: "t", delta: "." }));
  const { r, call } = await start({ agents: [scripted(long, { delay: 10 })] });
  const thread = (await call(`/api/projects/${await project(call)}/threads`, {})).json
    .thread as string;
  const s = await socket(r);
  s.watch(thread);
  await call(`/api/threads/${thread}/send`, { text: "go" });
  const busy = await call(`/api/threads/${thread}/send`, { text: "go again" });
  expect(busy.status).toBe(409);
  expect(busy.json.error).toMatch(/still working/);
  await until(() => s.got.some((m) => m.type === "delta"));
  await call(`/api/threads/${thread}/stop`, {});
  await until(() => ended(s.items(thread)));
  expect(s.items(thread).at(-1)).toMatchObject({ kind: "end", reason: "stopped" });
});

test("after a restart the conversation is there and the next turn resumes its session", async () => {
  const starts: StartOptions[] = [];
  const recording = (): Agent => {
    const inner = scripted();
    return {
      ...inner,
      start: (o) => {
        starts.push(o);
        return inner.start(o);
      },
    };
  };
  const first = await start({ agents: [recording()] });
  const thread = (await first.call(`/api/projects/${await project(first.call)}/threads`, {})).json
    .thread as string;
  const s = await socket(first.r);
  s.watch(thread);
  await first.call(`/api/threads/${thread}/send`, { text: "one" });
  await until(() => ended(s.items(thread)), SLOW_RUNNER_MS);
  const before = s.items(thread);
  s.ws.close();
  await first.r.stop();
  servers.splice(servers.indexOf(first.r), 1);

  const second = await start({ agents: [recording()], home: first.home });
  const t = await socket(second.r);
  t.watch(thread);
  await until(() => t.got.some((m) => m.type === "thread"), SLOW_RUNNER_MS);
  expect(t.items(thread)).toEqual(before);
  await second.call(`/api/threads/${thread}/send`, { text: "two" });
  await until(() => t.items(thread).filter((i) => i.kind === "end").length === 2, SLOW_RUNNER_MS);
  expect(starts.map((o) => o.resume)).toEqual([undefined, "scripted-1"]);
  expect(starts[0]?.servers?.mockingbird?.args?.at(-1)).toBe("mcp");
  expect(starts[0]?.servers?.mockingbird?.env).toEqual({
    MOCKINGBIRD_HOME: first.home,
    MOCKINGBIRD_THREAD: String(starts[0]?.dir),
  });
  // The workspace's engine by its name, not "any tool with mockingbird in its name" (#418).
  expect(starts[0]?.instructions).toContain('the tool server named exactly "mockingbird"');
  expect(starts[0]?.instructions).toContain("never edit, move or delete anything there"); // #400
  expect(starts[0]?.instructions).toContain("Never write a path or a file's name in a reply"); // #405
  expect(starts[0]?.instructions).toContain("A graphic can come from any program"); // #986
  expect(starts[0]?.instructions).toContain("A final render may take minutes");
  expect(starts[0]?.instructions).toContain("has to finish before your turn ends");
  // The video already there, so the agent edits it and doesn't make a second (#401).
  expect(starts[0]?.instructions).toContain('already here: "Film" (videos/Film/project.json)');
  // It may make more, and says so, since keeping takes them all (#965).
  expect(starts[0]?.instructions).toContain("you may make several tries, each its own video");
  expect(starts[0]?.instructions).toContain("tell them which there are before they keep");
  expect(t.items(thread).map((i) => i.id)).toContain("2/user");
  // Two servers and two saved turns: room for a wait at each of the three steps.
}, 90_000);

test("a turn a crash left open is ended, and its question answered no", async () => {
  const home = temp();
  const db = workspaceDb(home);
  db.addThread({
    id: "t-1",
    projectId: "p",
    name: "t-1",
    dir: home,
    title: "x",
    agent: "scripted",
  });
  db.putItem("t-1", { id: "1/user", at: 1, kind: "user", text: "hi" });
  db.putItem("t-1", { id: "1:q", at: 2, kind: "question", title: "?", tool: "look", input: {} });
  db.putItem("t-1", { id: "1:u", at: 3, kind: "tool", name: "render", state: "running" });
  db.close();
  const { r } = await start({ home });
  const s = await socket(r);
  s.watch("t-1");
  await until(() => s.got.some((m) => m.type === "thread"));
  expect(s.items("t-1").map(({ at: _, ...i }) => i)).toEqual([
    { id: "1/user", kind: "user", text: "hi" },
    {
      id: "1:q",
      kind: "question",
      title: "?",
      tool: "look",
      input: {},
      answer: { allow: false },
      unanswered: true,
    },
    { id: "1:u", kind: "tool", name: "render", state: "failed" },
    { id: "1/end", kind: "end", reason: "stopped" },
  ]);
});

test("an upload is saved under the home's uploads, and its name can't lead out", async () => {
  const { r, base, home } = await start();
  const up = (name: string, type = "application/octet-stream") =>
    fetch(`${base}/api/uploads?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${r.token}`, "content-type": type },
      body: "bytes",
    });
  const res = await up("../../../escape.txt");
  expect(res.status).toBe(200);
  const { path } = (await res.json()) as { path: string };
  expect(path.startsWith(join(home, "uploads"))).toBe(true);
  expect(path.endsWith("escape.txt")).toBe(true);
  expect(readFileSync(path, "utf8")).toBe("bytes");
  expect((await up("..")).status).toBe(400);
  expect((await up("x.txt", "application/json")).status).toBe(415);
});

test("a model goes back to the agent's default, and a failed turn never says git", async () => {
  const failing: Script = () => {
    throw new Error("fatal: not a git repository");
  };
  const { r, call } = await start({ agents: [{ ...scripted(failing), id: "claude" }] });
  const id = await project(call);
  const made = await call(`/api/projects/${id}/threads`, { model: "opus" });
  const thread = made.json.thread as string;
  const row = async () =>
    ((await call("/api/state")).json as unknown as State).projects[0]?.threads[0];
  expect((await row())?.model).toBe("opus");
  expect((await call(`/api/threads/${thread}`, { model: null })).status).toBe(200);
  expect((await row())?.model).toBeUndefined();

  const s = await socket(r);
  s.watch(thread);
  await call(`/api/threads/${thread}/send`, { text: "hi" });
  await until(() => ended(s.items(thread)));
  const end = s.items(thread).at(-1);
  expect(end).toMatchObject({ kind: "end", reason: "failed" });
  expect(JSON.stringify(end)).not.toMatch(/\bgit\b|repository/);
  expect((await row())?.running).toBe(false);
});

test("an agent driven over the Agent Client Protocol asks, is answered, and is resumed on the next turn", async () => {
  // The stand-in agent of packages/agents' own tests, started as a real program.
  const fixtures = join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "packages",
    "agents",
    "test",
    "fixtures",
  );
  const fake = acp({
    id: "fake",
    name: "Fake",
    command: process.execPath,
    args: [join(fixtures, "acp-agent.ts")],
  });
  const { r, call } = await start({ agents: [fake] });
  const thread = (await call(`/api/projects/${await project(call)}/threads`, {})).json
    .thread as string;
  const s = await socket(r);
  s.watch(thread);
  expect(s.state().agents).toEqual([
    { id: "fake", name: "Fake", models: [], efforts: [], ready: true },
  ]);
  await call(`/api/threads/${thread}/send`, { text: "ask first" });
  await until(() => s.items(thread).some((i) => i.kind === "question"), SLOW_RUNNER_MS);
  const question = s.items(thread).find((i) => i.kind === "question");
  expect(question).toMatchObject({ title: "Fake wants to use write", tool: "write" });
  const answer = { question: question?.id, answer: { allow: true } };
  expect((await call(`/api/threads/${thread}/answer`, answer)).status).toBe(200);
  await until(() => ended(s.items(thread)), SLOW_RUNNER_MS);
  expect(s.items(thread).map(({ at: _, ...i }) => i)).toEqual([
    { id: "1/user", kind: "user", text: "ask first" },
    {
      id: "1:call_1",
      kind: "tool",
      name: "write",
      state: "done",
      input: { filePath: "/thread/note.txt", content: "ready\n" },
      output: "Wrote file successfully.",
    },
    {
      id: "1:q1",
      kind: "question",
      title: "Fake wants to use write",
      tool: "write",
      input: { filepath: "/thread/note.txt", diff: "@@ -0,0 +1,1 @@\n+ready\n" },
      answer: { allow: true },
    },
    { id: "1:text:1", kind: "text", text: "Picked once." },
    { id: "1/end", kind: "end", reason: "finished" },
  ]);

  // The next turn is a new program that loads the same conversation, in the thread's folder.
  await until(() => s.state().projects[0]?.threads[0]?.running === false, SLOW_RUNNER_MS);
  await call(`/api/threads/${thread}/send`, { text: "echo" });
  await until(() => s.items(thread).filter((i) => i.kind === "end").length === 2, SLOW_RUNNER_MS);
  const said = s.items(thread).findLast((i) => i.kind === "text");
  const heard = JSON.parse(said?.kind === "text" ? said.text : "{}");
  expect(heard).toMatchObject({ loaded: true, text: "echo", started: { sessionId: "ses_new1" } });
  expect(heard.started.cwd).toEndWith(thread);
  expect(heard.started.mcpServers.map((m: { name: string }) => m.name)).toEqual(["mockingbird"]);
  // Two agent programs and four waits, each of which can stall on a slow runner (#670).
}, 90_000);
