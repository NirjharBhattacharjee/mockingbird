import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scripted } from "@mockingbird/agents";
import { load, NEWER } from "@mockingbird/timeline";
import type { State } from "@mockingbird/wire";
import { plain } from "../src/workspace/hand-check.ts";
import { workspaceDb } from "../src/workspace/projects.ts";
import { cleanup, NOT_PLAIN, setup } from "./workspace-setup.ts";

/** What the server takes that the page never sends (#428), and folders that went away (#415). */

afterEach(cleanup);

/** git's config in `dir`, set straight, as a user could. */
const config = (dir: string, key: string, value: string) =>
  Bun.spawnSync(["git", "-C", dir, "config", key, value]);

const state = async (base: string, headers: Record<string, string>) =>
  (await (await fetch(`${base}/api/state`, { headers })).json()) as State;

test("a control character in a title's words or a thread's name is taken out, and the version is saved", async () => {
  const { hand, file, video, call, thread, base, r } = await setup();
  const before = (await video()).versions.length;
  expect((await hand([{ op: "set", id: "t1", text: "bad\u0000 one\u0007" }])).status).toBe(200);
  expect(load(file).project.texts[0]?.text).toBe("bad one");
  const v = await video();
  expect(v.versions.length).toBe(before + 1);
  expect(v.unsaved).toBeUndefined();
  // Only control characters: nothing left to say.
  expect((await hand([{ op: "set", id: "t1", text: "\u0000\u0001" }])).status).toBe(400);

  expect((await call(`/api/threads/${thread}`, { title: "Cut\u0000 it" })).status).toBe(200);
  const headers = { authorization: `Bearer ${r.token}` };
  const t = (await state(base, headers)).projects[0]?.threads.find((x) => x.id === thread);
  expect(t?.title).toBe("Cut it");
});

test("keeping a thread whose name has a control character in it works", async () => {
  const { hand, call, thread, home } = await setup();
  await hand([{ op: "trim", id: "c1", to: 3 }]);
  // Straight into workspace.db, as a name saved before #428 could be.
  const db = workspaceDb(home);
  db.changeThread(thread, { title: "Old\u0000 name" });
  db.close();
  const kept = await call(`/api/threads/${thread}/keep`, {});
  expect(kept).toEqual({ status: 200, json: {} });
});

test("a body that isn't an object is refused in words", async () => {
  const { call } = await setup();
  for (const body of ['"abc"', "5", "[]", "true", "null"]) {
    const r = await call("/api/projects", body);
    expect(r.status).toBe(400);
    expect(String(r.json.error)).toBe(
      "That request couldn't be read. Reload the page and try again.",
    );
  }
});

test("a model the agent doesn't offer is refused", async () => {
  const claude = { ...scripted(), id: "claude", name: "Claude" };
  const { call, thread, base, r } = await setup({ agents: [claude] });
  const headers = { authorization: `Bearer ${r.token}` };
  const bad = await call(`/api/threads/${thread}`, { agent: "claude", model: "bogus-model" });
  expect(bad).toEqual({ status: 400, json: { error: "Pick a model from the list." } });
  const project = (await state(base, headers)).projects[0]?.id ?? "";
  const made = await call(`/api/projects/${project}/threads`, { model: "bogus-model" });
  expect(made.status).toBe(400);
  expect((await call(`/api/threads/${thread}`, { model: "haiku" })).status).toBe(200);
  const t = (await state(base, headers)).projects[0]?.threads.find((x) => x.id === thread);
  expect(t?.model).toBe("haiku");
});

test("a change by hand whose version couldn't be saved says so on the page", async () => {
  const { hand, dir, video } = await setup();
  // A save that fails: git refuses to save with no name to save it under.
  config(dir, "user.name", "");
  expect((await hand([{ op: "trim", id: "c1", to: 3 }])).status).toBe(200);
  expect((await video()).unsaved).toBe(true);
  config(dir, "user.name", "mockingbird");
  await hand([{ op: "trim", id: "c1", to: 2 }]);
  expect((await video()).unsaved).toBeUndefined();
});

test("a project whose folder is gone is marked, and opening it where it went brings it back", async () => {
  const { base, r, call } = await setup();
  const headers = { authorization: `Bearer ${r.token}` };
  const [p] = (await state(base, headers)).projects;
  expect(p?.missing).toBeUndefined();
  const moved = join(dirname(p?.dir ?? ""), "Film moved");
  renameSync(p?.dir ?? "", moved);
  expect((await state(base, headers)).projects[0]?.missing).toBe(true);
  const lib = await fetch(`${base}/api/projects/${p?.id}/library`, { headers });
  expect(lib.status).toBe(404);
  expect(((await lib.json()) as { error: string }).error).toBe(
    "This project's folder can't be found. If it was moved, open it from where it is now with Open a folder.",
  );
  expect((await call("/api/projects", { folder: moved })).json.project).toBe(p?.id);
  const back = (await state(base, headers)).projects[0];
  expect(back?.missing).toBeUndefined();
  expect(back?.dir).toBe(moved);
});

test("a video whose project file is damaged is named, and its last good version can be gone back to", async () => {
  const { file, video, call, thread } = await setup();
  const good = readFileSync(file, "utf8");
  writeFileSync(file, "{ not json");
  const v = await video();
  expect(v.damaged).toEqual(["Film"]);
  expect(v.unsaved).toBe(true);
  const last = v.versions[0]?.id;
  expect((await call(`/api/threads/${thread}/back`, { version: last })).status).toBe(200);
  expect(readFileSync(file, "utf8")).toBe(good);
  expect((await video()).damaged).toBeUndefined();
});

test("a video a newer mockingbird may have made is told apart from a damaged one (#1160)", async () => {
  const { file, video, hand } = await setup();
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), soon: 1 }));
  expect(await video()).toMatchObject({ damaged: ["Film"], newer: ["Film"] });
  const res = await hand([{ op: "trim", id: "c1", to: 3 }]);
  expect(res.json).toMatchObject({
    error: expect.stringContaining("A newer mockingbird may have"),
  });
  // The same if the file changed under a page that had it listed.
  expect(plain(new Error(`p.json: x has no soon. ${NEWER}`))).toContain(
    "A newer mockingbird may have",
  );
  writeFileSync(file, "{ not json");
  expect((await video()).newer).toEqual([]);
  const broken = await hand([{ op: "trim", id: "c1", to: 3 }]);
  expect(broken.json).toMatchObject({ error: "That video isn't in this thread. Reload the page." });
});

// chmod can't make a file unreadable on Windows, or to root.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a video file that can't be read is named with the other damaged ones",
  async () => {
    const { file, video } = await setup();
    const other = join(dirname(dirname(file)), "Other", "project.json");
    mkdirSync(dirname(other));
    writeFileSync(other, "{ not json");
    chmodSync(file, 0);
    try {
      expect((await video()).damaged).toEqual(["Film", "Other"]);
    } finally {
      chmodSync(file, 0o644);
    }
  },
);

test("keeping or going back in a thread whose folder is gone says so in words", async () => {
  const { call, thread, dir, video } = await setup();
  const last = (await video()).versions[0]?.id;
  rmSync(dir, { recursive: true, force: true });
  const kept = await call(`/api/threads/${thread}/keep`, {});
  const back = await call(`/api/threads/${thread}/back`, { version: last });
  for (const r of [kept, back]) {
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toStartWith("This thread's files can't be found");
    expect(String(r.json.error)).not.toMatch(NOT_PLAIN);
  }
});

test("keeping or going back when the project's folder is gone says so in words", async () => {
  const { call, thread, video, base, r } = await setup();
  const last = (await video()).versions[0]?.id;
  const [p] = (await state(base, { authorization: `Bearer ${r.token}` })).projects;
  renameSync(p?.dir ?? "", `${p?.dir}-moved`);
  const kept = await call(`/api/threads/${thread}/keep`, {});
  const back = await call(`/api/threads/${thread}/back`, { version: last });
  for (const x of [kept, back]) {
    expect(x.status).toBe(409);
    expect(String(x.json.error)).toStartWith("This project's folder can't be found");
  }
});
