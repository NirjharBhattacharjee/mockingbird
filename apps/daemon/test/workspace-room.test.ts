import { afterEach, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { newThread, removeThread, saveNow } from "@mockingbird/versions";
import { folderDeleted } from "../src/workspace/delete.ts";
import { createProject, threadsHome, workspaceDb } from "../src/workspace/projects.ts";
import { startServer } from "../src/workspace/server.ts";
import { UPLOAD_AGE } from "../src/workspace/uploads.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** Settling and deleting free the room, and take nothing of the user's (#1362). */

let log: Mock<typeof console.error>;
beforeEach(() => {
  log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await cleanup();
  log.mockRestore();
});

const MP4 = "\0\0\0\x0cftypdraf\0\0\0\x08moov";
const MAYBE_OUT =
  "That project's folder can't be found. If it's on a drive, connect the drive first. If not, archive the project instead.";
type Set = Awaited<ReturnType<typeof setup>>;

/** `setup`, with a request of any kind, and the rows as they are now. */
async function open() {
  const s = await setup();
  const headers = { authorization: `Bearer ${s.r.token}`, "content-type": "application/json" };
  const ask = async (method: string, path: string) => {
    const res = await fetch(s.base + path, { method, headers });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const rows = <T>(read: (ws: ReturnType<typeof workspaceDb>) => T): T => {
    const ws = workspaceDb(s.home);
    try {
      return read(ws);
    } finally {
      ws.close();
    }
  };
  const project = rows((ws) => ws.projects(true)[0]) as { id: string; dir: string };
  return { ...s, ask, rows, project, settle: (archived = true) => settle(s, archived) };
}
/** The real time, whatever a test's clock says. */
const now = Date.now;
/** Makes everything in `dir` two days old. */
function age(dir: string) {
  const old = new Date(now() - 2 * UPLOAD_AGE);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) age(join(dir, e.name));
    utimesSync(join(dir, e.name), old, old);
  }
}
const settle = (s: Set, archived: boolean) => s.call(`/api/threads/${s.thread}`, { archived });

/** Stills, previews and a finished video in the thread's folder; the edit names `frames-Used01`. */
function fill(dir: string) {
  const top = join(dir, ".stills");
  const names = ["frames-Used01", "frames-Free01", "scopes-Free02", "grade-Free03"];
  for (const name of [...names, "mine", "frames-of-mine"]) {
    mkdirSync(join(top, name), { recursive: true });
    writeFileSync(join(top, name, "1.jpg"), "a picture");
  }
  const video = join(dir, "videos", "Film");
  writeFileSync(join(video, "card.svg"), '<image href="../../.stills/frames-Used01/1.jpg"/>');
  for (const f of ["project-draft-1.mp4", "project-draft-2.mp4", "project-render-1.mp4"])
    writeFileSync(join(video, f), MP4);
  return {
    stills: () => readdirSync(top).sort(),
    videos: () => readdirSync(video).filter((f) => f.endsWith(".mp4")),
    all: [...names, "mine", "frames-of-mine"].sort(),
  };
}
const KEPT = ["frames-Used01", "frames-of-mine", "mine"];

test("settling clears the previews and the stills the edit doesn't name, and nothing of the user's", async () => {
  const s = await open();
  const { stills, videos } = fill(s.dir);
  // A page's packages and a hidden folder name none.
  for (const hidden of ["node_modules", ".cache"]) {
    mkdirSync(join(s.dir, hidden));
    writeFileSync(join(s.dir, hidden, "a.json"), "frames-Free01");
  }
  expect((await s.settle()).status).toBe(200);
  expect(stills()).toEqual(KEPT);
  expect(videos()).toEqual(["project-render-1.mp4"]);
  expect(readFileSync(join(s.project.dir, "footage", "a.mp4"), "utf8")).toBe("not really a video");
  expect(log).not.toHaveBeenCalled();
});

test("deleting a thread frees what its versions held", async () => {
  const s = await open();
  writeFileSync(join(s.dir, "videos", "Film", "look.css"), "only ever in this thread {}");
  saveNow(s.dir);
  const git = (...args: string[]) => Bun.spawnSync(["git", "-C", s.project.dir, ...args]);
  const id = git("rev-parse", `${s.thread}:videos/Film/look.css`).stdout.toString().trim();
  const held = () => git("cat-file", "-e", id).exitCode === 0;
  expect(held()).toBe(true);
  age(join(s.project.dir, ".git", "objects"));
  expect((await s.call(`/api/threads/${s.thread}/delete`, {})).status).toBe(200);
  await until(() => !held());
  expect(log).not.toHaveBeenCalled();
});

test("archiving a project ends its previews and clears its threads the same way", async () => {
  const s = await open();
  const { stills, videos } = fill(s.dir);
  await s.draft();
  await until(() => s.engine.asked.length === 1);
  expect((await s.call(`/api/projects/${s.project.id}`, { archived: true })).status).toBe(200);
  expect(s.engine.asked[0]?.stopped).toBe(true);
  expect(stills()).toEqual(KEPT);
  expect(videos()).toEqual(["project-render-1.mp4"]);
  // Renamed, not archived: nothing goes.
  const again = fill(s.dir);
  await s.call(`/api/projects/${s.project.id}`, { archived: false });
  await s.call(`/api/projects/${s.project.id}`, { name: "Other" });
  expect(again.stills()).toEqual(again.all);
});

for (const whole of [false, true]) {
  test(`a thread brought back while its ${whole ? "project is archived" : "preview is being stopped"} loses nothing`, async () => {
    const s = await open();
    const { stills, videos, all } = fill(s.dir);
    await s.draft();
    await until(() => s.engine.asked.length === 1);
    let release = () => {};
    (s.engine.asked[0] as { gone?: Promise<void> }).gone = new Promise<void>((ok) => {
      release = ok;
    });
    const path = whole ? `/api/projects/${s.project.id}` : `/api/threads/${s.thread}`;
    const settling = s.call(path, { archived: true });
    await until(() => s.engine.asked[0]?.stopped === true);
    expect((await s.call(path, { archived: false })).status).toBe(200);
    release();
    expect((await settling).status).toBe(200);
    expect(stills()).toEqual(all);
    expect(videos().length).toBe(3);
  });
}

// chmod doesn't stop Windows or root reading a file.
const lockable = process.platform !== "win32" && process.getuid?.() !== 0;

test.skipIf(!lockable)("an edit that can't be read may name any still, so all stay", async () => {
  const s = await open();
  const { stills, all } = fill(s.dir);
  const page = join(s.dir, "videos", "Film", "card.svg");
  chmodSync(page, 0);
  expect((await s.settle()).status).toBe(200);
  chmodSync(page, 0o644);
  expect(stills()).toEqual(all);
});

test("a still the edit uses through a link stays", async () => {
  const s = await open();
  const { stills } = fill(s.dir);
  const still = join(s.dir, ".stills", "frames-Free01");
  symlinkSync(still, join(s.dir, "videos", "Film", "opening"), "junction");
  expect((await s.settle()).status).toBe(200);
  expect(stills()).toEqual(["frames-Free01", ...KEPT]);
});

test("stills behind a link stay", async () => {
  const s = await open();
  fill(s.dir);
  const [top, moved] = [join(s.dir, ".stills"), join(s.home, "elsewhere")];
  renameSync(top, moved);
  symlinkSync(moved, top, "junction");
  mkdirSync(join(s.home, "linked"));
  expect((await s.settle()).status).toBe(200);
  expect(readdirSync(moved).length).toBe(6);
});

test("a settled thread's size is its own files, no link followed, kept until it changes", async () => {
  const s = await open();
  const size = async () => (await s.ask("GET", `/api/threads/${s.thread}/size`)).json.bytes;
  await s.settle();
  const was = (await size()) as number;
  writeFileSync(join(s.dir, "big.bin"), "x".repeat(5000));
  writeFileSync(join(s.project.dir, "footage", "more.mp4"), "x".repeat(9000)); // linked, not its own
  expect(await size()).toBe(was);
  await s.settle(false);
  expect(await size()).toBe(was + 5000);
  await s.settle();
  expect(await size()).toBe(was + 5000);
  rmSync(s.dir, { recursive: true });
  await s.settle(false);
  expect(await size()).toBe(0);
});

test("a project whose folder was deleted leaves the list, with its threads and what's kept of them", async () => {
  const s = await open();
  const { id, dir } = s.project;
  const second = (await s.call(`/api/projects/${id}/threads`, {})).json.thread as string;
  s.rows((ws) => {
    ws.putItem(s.thread, { id: "1/user" });
    for (const key of [
      `renders-copied:${id}`,
      `library-at:${id}`,
      `renders-copied:x${id}`,
      "prefs",
    ])
      ws.setSetting(key, "{}");
  });
  const remove = () => s.ask("DELETE", `/api/projects/${id}`);
  // Its folder is there, or away with the folder it was in: nothing goes.
  const there = await remove();
  expect([there.status, there.json.error]).toEqual([
    409,
    "That project's folder is still there, so it stays in the list. Archive the project instead.",
  ]);
  const drive = dirname(dir);
  renameSync(drive, `${drive}-out`);
  expect(await remove()).toEqual({ status: 409, json: { error: MAYBE_OUT } });
  // The folder a drive is plugged into can stay behind, with nothing in it.
  mkdirSync(drive);
  expect(await remove()).toEqual({ status: 409, json: { error: MAYBE_OUT } });
  rmdirSync(drive);
  renameSync(`${drive}-out`, drive);
  expect(s.rows((ws) => ws.threads(id).length)).toBe(2);
  expect(existsSync(s.dir)).toBe(true);

  rmSync(dir, { recursive: true });
  writeFileSync(join(drive, "notes.txt"), "something else in that folder");
  expect((await remove()).status).toBe(200);
  expect((await remove()).status).toBe(404);
  s.rows((ws) => {
    expect(ws.projects(true)).toEqual([]);
    expect(ws.threads()).toEqual([]);
    expect(ws.items(s.thread)).toEqual([]);
    const left = (key: string) => ws.setting(key) !== undefined;
    expect([`renders-copied:${id}`, `library-at:${id}`].map(left)).toEqual([false, false]);
    expect([`renders-copied:x${id}`, "prefs"].map(left)).toEqual([true, true]);
  });
  expect(second).not.toBe(s.thread);
  expect(readdirSync(threadsHome(s.home))).toEqual([]);
});

test("a project whose folder comes back, or was opened from its new place, part way keeps the rest", async () => {
  const s = await open();
  const { id, dir } = s.project;
  await s.call(`/api/projects/${id}/threads`, {});
  const [newest] = s.rows((ws) => ws.threads(id));
  // The first thread's preview takes its time to end, and the user opens the folder meanwhile.
  await s.call(`/api/threads/${newest?.id}/render`, { video: "Film" });
  await until(() => s.engine.asked.length === 1);
  let release = () => {};
  (s.engine.asked[0] as { gone?: Promise<void> }).gone = new Promise<void>((ok) => {
    release = ok;
  });
  renameSync(dir, `${dir} moved`);
  const removing = s.ask("DELETE", `/api/projects/${id}`);
  await until(() => s.engine.asked[0]?.stopped === true);
  expect((await s.call("/api/projects", { folder: `${dir} moved` })).json.project).toBe(id);
  release();
  expect((await removing).status).toBe(409);
  s.rows((ws) => {
    expect(ws.project(id)?.dir).toBe(`${dir} moved`);
    expect(ws.threads(id).length).toBe(1);
  });
});

test("only a folder that's gone from one that's there was deleted, and not where a drive may be out", () => {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-drive-")));
  try {
    expect(folderDeleted(join(top, "p"))).toBe(false); // the folder it was in has nothing in it
    writeFileSync(join(top, ".DS_Store"), "");
    expect(folderDeleted(join(top, "p"))).toBe(false); // nor anything of the user's
    writeFileSync(join(top, "file"), "");
    expect(folderDeleted(join(top, "p"))).toBe(true);
    expect(folderDeleted(top)).toBe(false);
    expect(folderDeleted(join(top, "drive", "p"))).toBe(false);
    expect(folderDeleted(join(top, "file", "p"))).toBe(false);
    symlinkSync(join(top, "nowhere"), join(top, "link"), "junction");
    expect(folderDeleted(join(top, "link"))).toBe(false);
    // The project is the drive, or the empty folder the drive is plugged into stays.
    mkdirSync(join(top, "drive"));
    for (const dir of [join(top, "p"), join(top, "drive", "p")])
      expect(folderDeleted(dir, [top])).toBe(false);
    expect(folderDeleted(join(top, "p"), [join(top, "drive")])).toBe(true);
  } finally {
    rmSync(top, { recursive: true });
  }
});

test("an upload only a deleted thread's versions named goes at a start once the hour is up; a live one's stays", async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-start-")));
  try {
    const ws = workspaceDb(home);
    const { dir } = createProject(ws, "Film", home);
    const missing = createProject(ws, "Other", join(home));
    rmSync(missing.dir, { recursive: true });
    const threads = ["live", "gone"].map((name, i) => {
      const id = `${i}`.repeat(16);
      mkdirSync(join(home, "uploads", id), { recursive: true });
      const path = join(home, "uploads", id, "take.mp4");
      writeFileSync(path, "video");
      const at = newThread(dir, name, threadsHome(home));
      const file = join(at, "videos", "Film", "project.json");
      edit(file, [{ op: "add", type: "clip", path, from: 0, to: 1 }]);
      saveNow(at);
      edit(file, [{ op: "remove", id: "c1" }]);
      saveNow(at); // named by a version only
      return { id, at };
    });
    await removeThread(dir, "gone");
    const left = () => readdirSync(join(home, "uploads"));
    // An upload counts as old by when it was made, too: a start two days on.
    const later = spyOn(Date, "now").mockImplementation(() => now() + 2 * UPLOAD_AGE);
    const start = async (done: () => boolean) => {
      const r = await startServer({ home, port: 0, agents: [] });
      await until(done, 10_000);
      await r.stop();
    };
    try {
      age(join(dir, ".git", "objects"));
      const kept = () =>
        log.mock.calls.some(([m]) => `${m}`.startsWith("mockingbird: uploads kept"));
      await start(kept); // the other project's folder can't be found: it may be out
      expect(left().length).toBe(2);
      ws.deleteProject(missing.id);
      await start(() => left().length < 2);
      expect(left()).toEqual([threads[0]?.id ?? ""]);
    } finally {
      later.mockRestore();
      ws.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
