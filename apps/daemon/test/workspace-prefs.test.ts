import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import type { WorkspaceThread } from "@mockingbird/store";
import { edit } from "@mockingbird/timeline";
import type { ServerMessage, State } from "@mockingbird/wire";
import { SIDE, startOptions } from "../src/workspace/instructions.ts";
import { PREFS_MAX } from "../src/workspace/prefs.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** Saved settings and side chats (#536), on a temp MOCKINGBIRD_HOME. */

const dirs: string[] = [];
const servers: Running[] = [];
const sockets: WebSocket[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-prefs-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start(home = temp()) {
  const r = await startServer({ home, port: 0, agents: [scripted()] });
  servers.push(r);
  const call = async (path: string, method = "GET", body?: string, token = r.token) => {
    const res = await fetch(`http://127.0.0.1:${r.port}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
    });
    const text = await res.text();
    // A refused token is answered in plain words, not JSON.
    const json = res.ok || res.status >= 404 ? JSON.parse(text) : { text };
    return { status: res.status, json: json as Record<string, unknown> };
  };
  return { r, home, call };
}

test("settings are {} at first, set a few names at a time, kept over a restart, and capped", async () => {
  const { r, home, call } = await start();
  expect(await call("/api/prefs")).toEqual({ status: 200, json: {} });
  expect((await call("/api/prefs", "GET", undefined, "wrong")).status).toBe(403);
  const saved = { theme: "mocha", font: "Mono", sidebar: { width: 300, open: true } };
  expect(await call("/api/prefs", "PATCH", JSON.stringify(saved))).toEqual({
    status: 200,
    json: saved,
  });
  // A name set again is replaced, one sent as null is taken off, the rest stay.
  const patch = JSON.stringify({ theme: "latte", sidebar: null });
  expect((await call("/api/prefs", "PATCH", patch)).json).toEqual({ theme: "latte", font: "Mono" });

  const big = JSON.stringify({ pad: "x".repeat(PREFS_MAX) });
  expect((await call("/api/prefs", "PATCH", big)).status).toBe(413);
  // Under the cap on its own, over it once merged.
  const half = JSON.stringify({ pad: "x".repeat(PREFS_MAX / 2) });
  expect((await call("/api/prefs", "PATCH", half)).status).toBe(200);
  expect(
    (await call("/api/prefs", "PATCH", JSON.stringify({ pad2: "x".repeat(PREFS_MAX / 2) }))).status,
  ).toBe(413);
  expect((await call("/api/prefs", "PATCH", JSON.stringify({ pad: null }))).status).toBe(200);
  for (const bad of ["[1]", "null", "nope"]) {
    expect((await call("/api/prefs", "PATCH", bad)).status).toBe(400);
  }
  expect((await call("/api/prefs", "PUT", "{}")).status).toBe(405);
  expect((await call("/api/prefs")).json).toEqual({ theme: "latte", font: "Mono" });

  await r.stop();
  servers.splice(0);
  const again = await start(home);
  expect((await again.call("/api/prefs")).json).toEqual({ theme: "latte", font: "Mono" });
});

test("two windows saving different names at once both keep theirs (#558)", async () => {
  const { call } = await start();
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      call("/api/prefs", "PATCH", JSON.stringify({ [`name${i}`]: i })),
    ),
  );
  const all = (await call("/api/prefs")).json;
  expect(Object.keys(all)).toHaveLength(20);
});

test("a project has one side chat, shown as side, never what a new window opens", async () => {
  const { r, call } = await start();
  const folder = join(temp(), "Film");
  edit(join(folder, "videos", "Film", "project.json"), []);
  const id = (await call("/api/projects", "POST", JSON.stringify({ folder }))).json.project;
  const make = async (body: object) =>
    (await call(`/api/projects/${id}/threads`, "POST", JSON.stringify(body))).json.thread as string;
  const main = await make({});
  const side = await make({ side: true });
  expect(await make({ side: true })).toBe(side);
  expect(side).not.toBe(main);

  // Settled, the side chat isn't the project's; asking for it brings that one back (#553).
  const state = async () => ((await call("/api/state")).json as unknown as State).projects[0];
  const mine = async () => (await state())?.threads.find((x) => x.id === side);
  expect(
    (await call(`/api/threads/${side}`, "POST", JSON.stringify({ archived: true }))).status,
  ).toBe(200);
  expect((await mine())?.archived).toBe(true);
  expect(await make({ side: true })).toBe(side);
  expect((await mine())?.archived).toBe(false);

  const ws = new WebSocket(`ws://127.0.0.1:${r.port}/api/ws`, {
    headers: { authorization: `Bearer ${r.token}` },
  } as unknown as string[]);
  sockets.push(ws);
  const got: ServerMessage[] = [];
  ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
  await new Promise((ok) => {
    ws.onopen = ok;
  });
  ws.send(JSON.stringify({ type: "watch", thread: main }));
  ws.send(JSON.stringify({ type: "watch", thread: side }));
  while (got.filter((m) => m.type === "thread").length < 2) await Bun.sleep(5);

  const threads = ((await call("/api/state")).json as unknown as State).projects[0]?.threads ?? [];
  const byId = (t: string) => threads.find((x) => x.id === t);
  expect(byId(side)?.side).toBe(true);
  expect(byId(main)?.side).toBeUndefined();
  expect(byId(main)?.openedAt).toBeNumber();
  expect(byId(side)?.openedAt).toBeUndefined();
});

test("a side chat's agent is told it's a side conversation, and a thread's isn't", () => {
  const dir = temp();
  const row: WorkspaceThread = {
    ...{ id: "t", projectId: "p", name: "t", dir, title: "x", agent: "scripted" },
    ...{ usage: {}, createdAt: 0, updatedAt: 0 },
  };
  expect(startOptions(row, {}).instructions).not.toContain(SIDE);
  expect(startOptions({ ...row, side: true }, {}).instructions).toContain(SIDE);
});
