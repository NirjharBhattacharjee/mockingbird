import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { openStore } from "@mockingbird/store";
import type { ColourNote, ColourNotes } from "@mockingbird/wire";
import { type Running, startServer } from "../src/workspace/server.ts";

/** The workspace's list of colour notes (#1395), on a temp MOCKINGBIRD_HOME. */

const dirs: string[] = [];
const servers: Running[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function start() {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-notes-")));
  dirs.push(home);
  const r = await startServer({ home, port: 0, agents: [scripted()] });
  servers.push(r);
  const call = async (path: string, body?: unknown, token = r.token) => {
    const res = await fetch(`http://127.0.0.1:${r.port}/api/colour-notes${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = res.ok || res.status >= 404 ? await res.json() : {};
    return { status: res.status, json: json as ColourNotes & { error?: string } };
  };
  return { home, call };
}

test("the notes are listed, said yes to as they were shown, and forgotten", async () => {
  const { home, call } = await start();
  // Listing makes no data.db.
  expect((await call("")).json).toEqual({ notes: [] });
  expect(existsSync(join(home, "data.db"))).toBe(false);
  expect((await call("", undefined, "wrong")).status).toBe(403);

  const store = openStore(join(home, "data.db"));
  store.keepColourNote({ said: "My phone goes blue indoors", confirmed: false });
  const liked = { grade: "film warm at strength 0.8", video: "Interview" };
  store.keepColourNote({ said: "I love this one", liked, confirmed: false });
  store.close();
  const [fact, grade] = (await call("")).json.notes as [ColourNote, ColourNote];
  expect(fact).toMatchObject({ said: "My phone goes blue indoors", confirmed: false });
  expect(grade.liked).toEqual(liked);

  // A grade that's changed since the page showed it isn't said yes to unseen.
  const stale = { ...grade, liked: { ...liked, grade: "film cool at strength 1" } };
  expect((await call("/yes", stale)).status).toBe(409);
  expect((await call("/forget", stale)).status).toBe(409);
  expect((await call("")).json.notes[1]?.confirmed).toBe(false);

  const yes = (await call("/yes", grade)).json.notes;
  expect(yes.map((n) => [n.id, n.confirmed])).toEqual([
    [fact.id, false],
    [grade.id, true],
  ]);
  expect(yes[1]?.liked).toEqual(liked);

  expect((await call("/forget", fact)).json.notes.map((n) => n.id)).toEqual([grade.id]);
  // Forgetting one that's already gone is no fault.
  expect((await call("/forget", fact)).status).toBe(200);
  expect((await call("/yes", fact)).status).toBe(409);
  expect((await call("/yes", { id: "1" })).status).toBe(400);
});
