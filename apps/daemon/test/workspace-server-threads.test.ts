import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { edit } from "@mockingbird/timeline";
import type { ServerMessage, State } from "@mockingbird/wire";
import { FOLDER_GONE } from "../src/workspace/projects.ts";
import { titleOf } from "../src/workspace/runs.ts";
import { type Running, startServer } from "../src/workspace/server.ts";

/** Starting a thread through the server, as the QA pass of #559 found it. */

const dirs: string[] = [];
const servers: Running[] = [];
const sockets: WebSocket[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-threads-")));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A server with one project opened from a folder, and a socket that keeps the states it's sent. */
async function start() {
  const r = await startServer({ home: temp(), port: 0, agents: [scripted()] });
  servers.push(r);
  const headers = { authorization: `Bearer ${r.token}`, "content-type": "application/json" };
  const call = async (path: string, body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${r.port}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const folder = join(temp(), "Film");
  edit(join(folder, "videos", "Film", "project.json"), []);
  const project = (await call("/api/projects", { folder })).json.project as string;
  const ws = new WebSocket(`ws://127.0.0.1:${r.port}/api/ws`, { headers } as unknown as string[]);
  sockets.push(ws);
  const states: State[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "state") states.push(m.state);
  };
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  const until = async (check: () => boolean) => {
    for (const end = Date.now() + 5000; !check(); await Bun.sleep(5)) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${check}`);
    }
  };
  await until(() => states.length > 0);
  return { call, folder, project, states, until };
}

test("a thread started in a project whose folder is gone says so, and the open page hears it", async () => {
  const { call, folder, project, states, until } = await start();
  expect(states.at(-1)?.projects[0]?.missing).toBeUndefined();
  renameSync(folder, `${folder} moved`);
  const refused = await call(`/api/projects/${project}/threads`, {});
  // Not "Run mockingbird doctor": nothing is missing from the computer, the folder moved.
  expect(refused).toEqual({ status: 404, json: { error: FOLDER_GONE } });
  // The list shows the project as missing without a reload.
  await until(() => states.at(-1)?.projects[0]?.missing === true);
  expect(states.at(-1)?.projects[0]?.threads).toEqual([]);
});

test("the side chat takes no number, so the threads in the list count 1, 2", async () => {
  const { call, project, states, until } = await start();
  const threads = `/api/projects/${project}/threads`;
  const first = (await call(threads, {})).json.thread;
  const chat = (await call(threads, { side: true })).json.thread;
  const second = (await call(threads, {})).json.thread;
  await until(() => states.at(-1)?.projects[0]?.threads.length === 3);
  const titles = new Map(states.at(-1)?.projects[0]?.threads.map((t) => [t.id, t.title]));
  expect(titles.get(first as string)).toBe("New thread 1");
  expect(titles.get(second as string)).toBe("New thread 2");
  // Still unnamed, so its first message names it as it does any thread.
  expect(titles.get(chat as string)).toBe("New thread");
});

test("a long title is cut between characters, never inside an emoji or a flag", () => {
  const start = "a".repeat(59);
  // The clapperboard is two units of a string and one character: the 60th, so it stays whole.
  expect(titleOf(`${start}\u{1F3AC} rest of the words`)).toBe(`${start}\u{1F3AC}\u2026`);
  // A flag is two code points that read as one.
  expect(titleOf(`${start}\u{1F1E7}\u{1F1E9} and more`)).toBe(`${start}\u{1F1E7}\u{1F1E9}\u2026`);
  // Still cut at a word when one ends in the second half, and left alone when it fits.
  expect(titleOf(`${"word ".repeat(12)}\u{1F3AC}`)).toBe(`${"word ".repeat(11)}word\u2026`);
  expect(titleOf(`${start}\u{1F3AC}`)).toBe(`${start}\u{1F3AC}`);
});
