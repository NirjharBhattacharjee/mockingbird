import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, newThread, projectId, saveNow } from "@mockingbird/versions";
import { threadsHome, workspaceDb } from "../src/workspace/projects.ts";
import { discardUpload, sweepUploads, UPLOAD_AGE } from "../src/workspace/uploads.ts";

/** The sweep of `<home>/uploads` at the server's start (#588). */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A sweep run two days on, so every upload made now is old to it. */
const LATER = Date.now() + 2 * UPLOAD_AGE;

let n = 0;
function home() {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-uploads-")));
  dirs.push(home);
  const ws = workspaceDb(home);
  const dir = join(home, "project");
  mkdirSync(join(dir, "videos", "intro"), { recursive: true });
  initProject(dir);
  const project = ws.addProject({ id: projectId(dir), name: "project", dir });
  /** An upload as `upload` makes one; its id is 16 hex characters. */
  const upload = (bytes = "video") => {
    const id = (n++).toString(16).padStart(16, "a");
    mkdirSync(join(home, "uploads", id), { recursive: true });
    writeFileSync(join(home, "uploads", id, "take.mp4"), bytes);
    return { id, path: join(home, "uploads", id, "take.mp4") };
  };
  const there = (id: string) => existsSync(join(home, "uploads", id));
  const edit = (clip: string) =>
    writeFileSync(
      join(dir, "videos", "intro", "project.json"),
      JSON.stringify({ clips: [{ path: clip }] }),
    );
  return { home, ws, dir, project, upload, there, edit };
}

test("an upload nothing names, a day old, goes; a younger one stays", async () => {
  const h = home();
  const gone = h.upload("0123456789");
  const young = h.upload();
  // Still being written: its file is newer than the folder.
  utimesSync(young.path, new Date(), new Date(LATER - UPLOAD_AGE / 2));
  const swept = await sweepUploads(h.home, h.ws, LATER);
  expect(swept).toEqual({ removed: [gone.id], bytes: 10 });
  expect(h.there(gone.id)).toBe(false);
  expect(h.there(young.id)).toBe(true);
  h.ws.close();
});

test("an upload a conversation, a project file, a past version, a thread or a link names stays", async () => {
  const h = home();
  const message = h.upload();
  const file = h.upload();
  const past = h.upload();
  const thread = h.upload();
  const linked = h.upload();
  const archived = h.upload();
  const loose = h.upload();
  const t = h.ws.addThread({
    id: "t-1",
    projectId: h.project.id,
    name: "t-1",
    dir: join(threadsHome(h.home), "x", "t-1"),
    title: "one",
    agent: "scripted",
  });
  h.ws.putItem(t.id, { id: "1/user", kind: "user", text: "cut this", files: [message.path] });
  // Kept in a version, then cut from the file: only the past version names it.
  h.edit(past.path);
  saveNow(h.dir, "first");
  h.edit(file.path);
  saveNow(h.dir, "second");
  // A thread's own copy of the edit names one from its folder.
  const td = newThread(h.dir, "t-2", threadsHome(h.home));
  writeFileSync(
    join(td, "videos", "intro", "project.json"),
    JSON.stringify({ clips: [{ path: `../../../../../uploads/${thread.id}/take.mp4` }] }),
  );
  // Finder's own file beside the threads isn't a thread.
  writeFileSync(join(threadsHome(h.home), "x.DS_Store"), "");
  writeFileSync(join(td, "..", ".DS_Store"), "");
  mkdirSync(join(h.dir, "footage"), { recursive: true });
  symlinkSync(linked.path, join(h.dir, "footage", "take.mp4"));
  // An archived project is read too.
  const other = join(h.home, "other");
  mkdirSync(other);
  writeFileSync(join(other, "notes.json"), JSON.stringify({ at: archived.path.toUpperCase() }));
  h.ws.archiveProject(h.ws.addProject({ id: "other", name: "other", dir: other }).id, true);

  const swept = await sweepUploads(h.home, h.ws, LATER);
  expect(swept.removed).toEqual([loose.id]);
  for (const u of [message, file, past, thread, linked, archived]) expect(h.there(u.id)).toBe(true);
  h.ws.close();
});

test("a check that fails keeps every upload", async () => {
  const h = home();
  const loose = h.upload();
  // git can't read this project's versions.
  rmSync(join(h.dir, ".git"), { recursive: true });
  writeFileSync(join(h.dir, ".git"), "gitdir: /nowhere\n");
  expect(await sweepUploads(h.home, h.ws, LATER)).toEqual({ removed: [], bytes: 0 });
  expect(h.there(loose.id)).toBe(true);
  h.ws.close();
});

test("a project whose folder can't be found keeps every upload: it may be on a drive that's out", async () => {
  const h = home();
  const loose = h.upload();
  h.ws.addProject({ id: "away", name: "away", dir: join(h.home, "unplugged") });
  expect((await sweepUploads(h.home, h.ws, LATER)).removed).toEqual([]);
  expect(h.there(loose.id)).toBe(true);
  h.ws.close();
});

test("only folders `upload` makes are swept: other names and links stay", async () => {
  const h = home();
  mkdirSync(join(h.home, "uploads", "mine"), { recursive: true });
  const target = mkdtempSync(join(tmpdir(), "mb-uploads-target-"));
  dirs.push(target);
  symlinkSync(target, join(h.home, "uploads", "bbbbbbbbbbbbbbbb"));
  expect((await sweepUploads(h.home, h.ws, LATER)).removed).toEqual([]);
  expect(existsSync(join(h.home, "uploads", "mine"))).toBe(true);
  expect(existsSync(target)).toBe(true);
  h.ws.close();
});

test("an SVG or other text names an upload wherever it is, the library's pictures too", async () => {
  const h = home();
  const top = h.upload();
  const pictures = h.upload();
  const sidecar = h.upload();
  const loose = h.upload();
  mkdirSync(join(h.dir, "footage"), { recursive: true });
  writeFileSync(join(h.dir, "footage", "take.json"), JSON.stringify({ from: sidecar.path }));
  const svg = (path: string) =>
    `<svg><image href="${path.replace("take.mp4", "logo.png")}"/></svg>`;
  writeFileSync(join(h.dir, "overlay.svg"), svg(top.path));
  mkdirSync(join(h.dir, "assets", "pictures"), { recursive: true });
  writeFileSync(join(h.dir, "assets", "pictures", "overlay.SVG"), svg(pictures.path));
  expect((await sweepUploads(h.home, h.ws, LATER)).removed).toEqual([loose.id]);
  h.ws.close();
});

test("a page's packages aren't read: a big file there doesn't stop the sweep", async () => {
  const h = home();
  const loose = h.upload();
  mkdirSync(join(h.dir, "videos", "intro", "node_modules"), { recursive: true });
  // Over the most a file to read may be, without writing it: a sparse file.
  const big = join(h.dir, "videos", "intro", "node_modules", "big.bin");
  writeFileSync(big, "");
  truncateSync(big, 65 * 1024 * 1024);
  expect((await sweepUploads(h.home, h.ws, LATER)).removed).toEqual([loose.id]);
  h.ws.close();
});

test("an attachment taken off a message has its upload removed, unless something names it (#570)", async () => {
  const h = home();
  const loose = h.upload();
  const named = h.upload();
  h.edit(named.path);
  expect(await discardUpload(h.home, h.ws, loose.path)).toBe(true);
  expect(h.there(loose.id)).toBe(false);
  expect(await discardUpload(h.home, h.ws, named.path)).toBe(false);
  expect(h.there(named.id)).toBe(true);
  // Never anything but an upload's own file.
  const outside = join(h.dir, "videos", "intro", "project.json");
  for (const path of [outside, join(h.home, "uploads", named.id), "uploads/x/y", 3]) {
    expect(await discardUpload(h.home, h.ws, path)).toBe(false);
  }
  expect(existsSync(outside)).toBe(true);
  h.ws.close();
});
