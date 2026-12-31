import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import type { Probe } from "../src/workspace/hand.ts";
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

test("a message waiting on a draft to stop starts nothing once its thread is being deleted (#443)", async () => {
  const { call, thread, dir, engine, release } = await held();
  const ask = (what: string, body = {}) => call(`/api/threads/${thread}/${what}`, body);
  const sending = ask("send", { text: "go" });
  await until(() => engine.asked[0]?.stopped === true);
  const deleting = ask("delete");
  await until(async () => (await ask("answer")).status === 409); // it has begun
  // It waits for the draft too, whose engine is still in the folder it removes.
  expect(existsSync(dir)).toBe(true);
  release();
  expect(await sending).toEqual({ status: 409, json: { error: "This thread is being deleted." } });
  expect((await deleting).status).toBe(200);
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

test("a question that comes in with a delete is answered before the thread goes (#1417)", async () => {
  const { base, call, r, thread, dir } = await setup();
  const deleting = call(`/api/threads/${thread}/delete`, {});
  const headers = { authorization: `Bearer ${r.token}` };
  const asked = fetch(`${base}/api/threads/${thread}/video`, { headers });
  Bun.sleepSync(200); // the server runs here too: it looks once both have come in
  expect((await asked).status).toBe(200);
  expect((await deleting).status).toBe(200);
  expect(existsSync(dir)).toBe(false);
});

/** The project's folder and the thread's name, from the workspace's database. */
function rows(home: string, thread: string) {
  const db = workspaceDb(home);
  const project = db.projects()[0]?.dir ?? "";
  const { name } = db.thread(thread) ?? { name: "" };
  db.close();
  return { project, name };
}

test("a delete cut short says so, and finishes on the next try", async () => {
  const { call, home, thread, dir } = await setup();
  const { project, name } = rows(home, thread);
  // A lock left on its versions: the folder goes, the rest can't yet.
  const lock = join(project, ".git", "refs", "heads", `${name}.lock`);
  writeFileSync(lock, "");
  expect(await call(`/api/threads/${thread}/delete`, {})).toEqual({
    status: 409,
    json: { error: "The thread couldn't be fully deleted. Try again." },
  });
  expect(existsSync(dir)).toBe(false);
  rmSync(lock);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
});

// chmod doesn't stop Windows or root removing a file.
const lockable = process.platform !== "win32" && process.getuid?.() !== 0;

test.skipIf(!lockable)(
  "a retry removes a folder git forgot but couldn't remove (#596)",
  async () => {
    const { call, home, thread, dir } = await setup();
    const stuck = join(dir, "stuck");
    mkdirSync(stuck);
    writeFileSync(join(stuck, "file"), "");
    chmodSync(stuck, 0o555);
    try {
      const asked = performance.now();
      expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(409);
      // Said at once, not after five seconds of trying a folder that can't be removed.
      expect(performance.now() - asked).toBeLessThan(2000);
      expect(existsSync(dir)).toBe(true);
    } finally {
      chmodSync(stuck, 0o755);
    }
    expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
    expect(existsSync(dir)).toBe(false);
    const db = workspaceDb(home);
    expect(db.thread(thread)).toBeFalsy();
    db.close();
  },
);

test("a thread's folder is deleted when its path is written another way (#442)", async () => {
  const { call, home, thread, dir } = await setup();
  const { project } = rows(home, thread);
  renameSync(project, `${project} moved`);
  // macOS's temp folder is /var to one and /private/var to another: a link stands in for that.
  const alias = join(process.env.MOCKINGBIRD_PROJECTS ?? "", "alias");
  symlinkSync(home, alias, "junction");
  const db = new Database(join(home, "workspace.db"));
  db.run("UPDATE thread SET dir = ? WHERE id = ?", [join(alias, relative(home, dir)), thread]);
  db.close();
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
  expect(existsSync(dir)).toBe(false);
});

test("a change by hand waiting on its footage changes nothing once its thread is deleted (#442)", async () => {
  // Measuring the footage waits until `measured` is called, then finds nothing to measure.
  let started = false;
  let measured = () => {};
  const probe = (() => {
    started = true;
    return new Promise((_, fail) => {
      measured = () => fail(new Error("no ffprobe"));
    });
  }) as unknown as Probe;
  const { call, thread, dir, engine, hand } = await setup({ probe });
  const editing = hand([{ op: "trim", id: "c1", to: 3 }]);
  await until(() => started);
  expect((await call(`/api/threads/${thread}/delete`, {})).status).toBe(200);
  measured();
  expect((await editing).status).toBe(404);
  expect(existsSync(dir)).toBe(false);
  expect(engine.asked.length).toBe(0);
});
