import { afterEach, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { saveNow } from "@mockingbird/versions";
import type { State, Stays } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** What "Delete all" goes by: a settled thread goes only when nothing of the user's goes with it (#1362). */

let log: Mock<typeof console.error>;
beforeEach(() => {
  log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await cleanup();
  log.mockRestore();
});

const MP4 = "\0\0\0\x0cftypdraf\0\0\0\x08moov";

async function open() {
  const s = await setup();
  const headers = { authorization: `Bearer ${s.r.token}`, "content-type": "application/json" };
  const get = async <T>(path: string) => {
    const res = await fetch(s.base + path, { headers });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  const at = `/api/threads/${s.thread}`;
  const ws = workspaceDb(s.home);
  const project = ws.projects(true)[0]?.dir ?? "";
  ws.close();
  await s.call(at, { archived: true });
  return {
    ...s,
    project,
    listed: async () => (await get<State>("/api/state")).projects[0],
    stays: () => get<Stays>(`${at}/stays?for=delete`),
    settle: (archived: boolean) => s.call(at, { archived }),
    /** The delete "Delete all" asks for. */
    remove: () => s.call(`${at}/delete`, { safe: true }),
    film: (name: string) => join(s.dir, "videos", "Film", name),
  };
}
const HOLDS = { status: 409, json: { error: "It may hold something that isn't in the project." } };

test("a settled thread with nothing of its own is safe, and goes", async () => {
  const s = await open();
  // What's cleared or made again anyway isn't something to lose.
  const again = ["project-draft-1.mp4", "project-draft-1.srt", "warm-board-1.mp4"];
  for (const name of [...again, "warm-board-1-sheet.jpg"]) writeFileSync(s.film(name), MP4);
  expect(await s.stays()).toEqual({ files: [], safe: true });
  expect((await s.remove()).status).toBe(200);
  expect(existsSync(s.dir)).toBe(false);
});

test("an edit that was never kept is something to lose, saved or not, until it's kept", async () => {
  const s = await open();
  edit(s.film("project.json"), [{ op: "remove", id: "c2" }]);
  expect(await s.stays()).toEqual({ files: [], unkept: true });
  expect(await s.remove()).toEqual(HOLDS);
  saveNow(s.dir);
  expect(await s.stays()).toEqual({ files: [], unkept: true });
  expect(await s.remove()).toEqual(HOLDS);
  expect(existsSync(s.film("project.json"))).toBe(true);
  expect((await s.call(`/api/threads/${s.thread}/keep`, {})).status).toBe(200);
  expect(await s.stays()).toEqual({ files: [], safe: true });
  // One that keeping refuses is still an edit the project hasn't got.
  edit(s.film("project.json"), [{ op: "remove", id: "c1" }]);
  rmSync(join(s.project, "videos", "Film"), { recursive: true });
  writeFileSync(join(s.project, "videos", "Film"), "in its way");
  expect(await s.remove()).toEqual(HOLDS);
});

test("a finished video the project hasn't got is named, whatever it's called, and one it has isn't", async () => {
  const s = await open();
  const when = new Date(2026, 0, 2);
  for (const name of ["project-render-1.mp4", "my short.mp4"]) {
    writeFileSync(s.film(name), MP4);
    utimesSync(s.film(name), when, when);
    expect(await s.stays()).toEqual({
      files: [{ name: `videos/Film/${name}`, bytes: MP4.length }],
    });
    expect(await s.remove()).toEqual(HOLDS);
    mkdirSync(join(s.project, "renders"), { recursive: true });
    const copy = join(s.project, "renders", "Film.mp4");
    writeFileSync(copy, MP4);
    utimesSync(copy, when, when);
    expect(await s.stays()).toEqual({ files: [], safe: true });
    rmSync(copy);
    rmSync(s.film(name));
  }
});

test("any other file that's only in the thread is something to lose, big or small", async () => {
  const s = await open();
  const names = ["bed.wav", "captions.srt", "thumb.png", "talk-matte.mp4", "half-made.mp4"];
  // Not a preview for its name, nor a tool's for its folder's.
  names.push("script-draft-2.md", "build/final.wav");
  mkdirSync(s.film("build"));
  for (const name of [...names, "master.mkv", "scene.blend"]) {
    writeFileSync(s.film(name), "only here");
    if (name === "scene.blend") truncateSync(s.film(name), 6 << 20);
    const { files, safe } = await s.stays();
    expect([files.map((f) => f.name), safe]).toEqual([[`videos/Film/${name}`], undefined]);
    expect(await s.remove()).toEqual(HOLDS);
    rmSync(s.film(name));
  }
  expect((await s.stays()).safe).toBe(true);
});

test("a video a keep left out is something to lose", async () => {
  const s = await open();
  const other = join(s.dir, "videos", "Extra", "project.json");
  edit(other, [{ op: "add", type: "text", text: "Extra", from: 0, to: 1 }]);
  edit(s.film("project.json"), [{ op: "remove", id: "c2" }]);
  saveNow(s.dir);
  const kept = await s.call(`/api/threads/${s.thread}/keep`, { leave: ["videos/Extra"] });
  expect(kept.status).toBe(200);
  const { left, safe } = await s.stays();
  expect([left, safe]).toEqual([["Extra"], undefined]);
  expect(await s.remove()).toEqual(HOLDS);
});

test("a thread that can't be checked isn't safe", async () => {
  const s = await open();
  // Its project's folder is away, then its own.
  for (const dir of [s.project, s.dir]) {
    renameSync(dir, `${dir}-away`);
    expect(await s.stays()).toEqual({ files: [], unsure: true });
    expect(await s.remove()).toEqual(HOLDS);
    renameSync(`${dir}-away`, dir);
  }
  // Its versions can't be read: what's in its folder is named all the same.
  writeFileSync(s.film("project-render-1.mp4"), MP4);
  renameSync(join(s.project, ".git"), join(s.project, "gone"));
  expect(await s.stays()).toEqual({
    files: [{ name: "videos/Film/project-render-1.mp4", bytes: MP4.length }],
    unsure: true,
  });
  expect(await s.remove()).toEqual(HOLDS);
  rmSync(s.film("project-render-1.mp4"));
  renameSync(join(s.project, "gone"), join(s.project, ".git"));
  expect(existsSync(s.film("project.json"))).toBe(true);
  expect((await s.stays()).safe).toBe(true);
});

test("a thread brought back while the question was open isn't deleted with the rest", async () => {
  const s = await open();
  await s.settle(false);
  expect(await s.remove()).toEqual({
    status: 409,
    json: { error: "It isn't settled any more." },
  });
  expect(existsSync(s.dir)).toBe(true);
  // Deleted by itself, after its own question, it goes whatever it holds.
  edit(s.film("project.json"), [{ op: "remove", id: "c2" }]);
  expect((await s.call(`/api/threads/${s.thread}/delete`, {})).status).toBe(200);
});

test("a missing project is said to be removable only when its folder was deleted", async () => {
  const s = await open();
  expect((await s.listed())?.missing).toBeUndefined();
  const drive = dirname(s.project);
  renameSync(drive, `${drive}-out`);
  expect(await s.listed()).toMatchObject({ missing: true });
  expect((await s.listed())?.removable).toBeUndefined();
  renameSync(`${drive}-out`, drive);
  writeFileSync(join(drive, "notes.txt"), "something else in that folder");
  rmSync(s.project, { recursive: true });
  expect(await s.listed()).toMatchObject({ missing: true, removable: true });
  // What its threads hold can still be told in part.
  writeFileSync(s.film("project-render-1.mp4"), MP4);
  expect(await s.stays()).toEqual({
    files: [{ name: "videos/Film/project-render-1.mp4", bytes: MP4.length }],
    unsure: true,
  });
});
