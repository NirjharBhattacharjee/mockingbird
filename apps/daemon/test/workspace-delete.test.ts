import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { workspaceDb } from "../src/workspace/projects.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** Deleting a thread in the cases #443 found. The rest of deleting is in workspace-server.test.ts. */

afterEach(cleanup);

const git = (dir: string, args: string[]) => Bun.spawnSync(["git", "-C", dir, ...args]);

/** A draft whose stop waits until `release` is called. */
async function held() {
  const s = await setup();
  await s.draft();
  await until(() => s.engine.asked.length === 1);
  let release = () => {};
  (s.engine.asked[0] as { gone?: Promise<void> }).gone = new Promise<void>((ok) => {
    release = ok;
  });
  return { ...s, release };
}

test("a message sent while its thread is being deleted is refused, and starts nothing (#443)", async () => {
  const { call, thread, dir, engine, release } = await held();
  const deleting = call(`/api/threads/${thread}/delete`, {});
  await until(() => engine.asked[0]?.stopped === true);
  const sent = await call(`/api/threads/${thread}/send`, { text: "go" });
  expect(sent).toEqual({ status: 409, json: { error: "This thread is being deleted." } });
  release();
  expect((await deleting).status).toBe(200);
  expect(existsSync(dir)).toBe(false);
});

test("a message waiting on a draft to stop starts nothing once its thread is deleted (#443)", async () => {
  const { call, thread, dir, engine, release } = await held();
  const sending = call(`/api/threads/${thread}/send`, { text: "go" });
  await until(() => engine.asked[0]?.stopped === true);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
  release();
  expect((await sending).status).toBe(404);
  expect(existsSync(dir)).toBe(false);
});

test("a thread of a project whose folder moved still has its own folder deleted (#443)", async () => {
  const { call, home, thread, dir } = await setup();
  const db = workspaceDb(home);
  const project = db.projects()[0]?.dir ?? "";
  db.close();
  renameSync(project, `${project} moved`);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
  expect(existsSync(dir)).toBe(false);
  // What its links pointed at stays.
  expect(readFileSync(join(`${project} moved`, "footage", "a.mp4"), "utf8")).toBe(
    "not really a video",
  );
});

test("a thread with nothing left of it on disk is deleted, not refused for ever (#443)", async () => {
  const { call, home, thread, dir } = await setup();
  const db = workspaceDb(home);
  const project = db.projects()[0]?.dir ?? "";
  const { name } = db.thread(thread) ?? { name: "" };
  db.close();
  rmSync(dir, { recursive: true, force: true });
  git(project, ["worktree", "prune"]);
  git(project, ["branch", "-D", name]);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
});
