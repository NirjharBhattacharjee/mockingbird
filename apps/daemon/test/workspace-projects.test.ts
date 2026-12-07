import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { newThread, versions } from "@mockingbird/versions";
import { importFile, kindOf, library } from "../src/workspace/library.ts";
import {
  adoptProject,
  createProject,
  findProject,
  threadsHome,
  videos,
  workspaceDb,
} from "../src/workspace/projects.ts";

const FIXTURE = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "hello.wav");

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "mb-projects-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a new project has its folders, a first video and a version, and is listed", () => {
  const home = temp();
  const ws = workspaceDb(home);
  const p = createProject(ws, "My: Launch / Video", temp());
  expect(p.name).toBe("My Launch Video");
  for (const f of ["footage", "assets/fonts", "assets/pictures", "assets/music", "renders"]) {
    expect(statSync(join(p.dir, f)).isDirectory()).toBe(true);
  }
  expect(videos(p.dir)).toEqual([
    { name: "My Launch Video", file: join(p.dir, "videos", "My Launch Video", "project.json") },
  ]);
  expect(versions(p.dir).map((v) => v.title)).toEqual(["video My Launch Video added"]);
  expect(ws.projects().map((x) => x.id)).toEqual([p.id]);
  expect(findProject(ws, "my launch video").dir).toBe(p.dir);
  expect(() => createProject(ws, "My Launch Video", join(p.dir, ".."))).toThrow("already there");
  expect(existsSync(join(home, "workspace.db"))).toBe(true);
  ws.close();
});

test("the project opened last lists first, and an archived one is left out", () => {
  const ws = workspaceDb(temp());
  const parent = temp();
  const a = createProject(ws, "A", parent);
  const b = createProject(ws, "B", parent);
  ws.openProject(a.id);
  expect(ws.projects()[0]?.id).toBe(a.id);
  ws.archiveProject(a.id, true);
  expect(ws.projects().map((p) => p.id)).toEqual([b.id]);
  expect(ws.projects(true).length).toBe(2);
  expect(existsSync(a.dir)).toBe(true); // archiving never touches the folder
  ws.close();
});

test("importing sorts by type, never writes over a file, and the copy is read-only", () => {
  const ws = workspaceDb(temp());
  const p = createProject(ws, "Imports", temp());
  const from = temp();
  writeFileSync(join(from, "take.mp4"), "first take");
  writeFileSync(join(from, "Inter.ttf"), "a font");
  writeFileSync(join(from, "logo.png"), "a picture");

  expect(importFile(p.dir, join(from, "take.mp4"))).toEqual({
    kind: "footage",
    path: join("footage", "take.mp4"),
  });
  expect(importFile(p.dir, join(from, "Inter.ttf")).path).toBe(
    join("assets", "fonts", "Inter.ttf"),
  );
  expect(importFile(p.dir, join(from, "logo.png")).path).toBe(
    join("assets", "pictures", "logo.png"),
  );
  // A sound is music, unless the import says it's footage (a voiceover).
  expect(importFile(p.dir, FIXTURE).path).toBe(join("assets", "music", "hello.wav"));
  expect(importFile(p.dir, FIXTURE, { as: "footage" }).path).toBe(join("footage", "hello.wav"));

  // The same file again is the one already there; a different one with its name gets a number.
  expect(importFile(p.dir, join(from, "take.mp4")).path).toBe(join("footage", "take.mp4"));
  writeFileSync(join(from, "take.mp4"), "second take, longer");
  expect(importFile(p.dir, join(from, "take.mp4")).path).toBe(join("footage", "take-2.mp4"));
  expect(readFileSync(join(p.dir, "footage", "take.mp4"), "utf8")).toBe("first take");

  expect(statSync(join(p.dir, "footage", "take.mp4")).mode & 0o222).toBe(0);
  expect(() => importFile(p.dir, join(from, "notes.xyz"))).toThrow("isn't a file");
  writeFileSync(join(from, "notes.xyz"), "?");
  expect(() => importFile(p.dir, join(from, "notes.xyz"))).toThrow("can't tell what");
  expect(kindOf("A.MOV")).toBe("footage");

  // A link leaves the file where it is.
  writeFileSync(join(from, "big.mov"), "big");
  importFile(p.dir, join(from, "big.mov"), { link: true });
  expect(realpathSync(join(p.dir, "footage", "big.mov"))).toBe(join(from, "big.mov"));

  expect(library(p.dir).map((i) => `${i.kind} ${i.name}`)).toEqual([
    "footage big.mov",
    "footage hello.wav",
    "footage take-2.mp4",
    "footage take.mp4",
    "music hello.wav",
    "pictures logo.png",
    "fonts Inter.ttf",
  ]);
  // Nothing imported is versioned.
  expect(versions(p.dir).length).toBe(1);
  ws.close();
});

test("a thread reads footage imported after it was made", () => {
  const home = temp();
  const ws = workspaceDb(home);
  const p = createProject(ws, "Threads", temp());
  const thread = newThread(p.dir, "idea", threadsHome(home));
  const { path } = importFile(p.dir, FIXTURE, { as: "footage" });
  expect(statSync(join(thread, path)).size).toBe(statSync(FIXTURE).size);
  ws.close();
});

test("adding a folder as it is versions it, and paths outside it still resolve from a thread", () => {
  const home = temp();
  const ws = workspaceDb(home);
  const root = temp();
  const folder = join(root, "Old Edit");
  mkdirSync(folder);
  writeFileSync(join(root, "outside.mp4"), "outside the project");
  writeFileSync(join(folder, "inside.mp4"), "inside the project");
  const file = join(folder, "short.json");
  edit(file, [
    { op: "add", type: "clip", path: "inside.mp4", from: 0, to: 2 },
    { op: "add", type: "clip", path: "../outside.mp4", from: 0, to: 2 },
  ]);
  writeFileSync(join(folder, "look.json"), '{"name":"a look, not a project"}');

  const p = adoptProject(ws, folder);
  expect(p.name).toBe("Old Edit");
  expect(videos(p.dir)).toEqual([{ name: "short", file }]);
  expect(load(file).project.clips.map((c) => c.path)).toEqual([
    "inside.mp4",
    join(root, "outside.mp4"),
  ]);
  expect(versions(p.dir).map((v) => v.title)).toEqual(["Added to mockingbird"]);
  expect(existsSync(join(folder, "footage"))).toBe(false); // nothing in it moved or was added

  const thread = newThread(p.dir, "idea", threadsHome(home));
  for (const c of load(join(thread, "short.json")).project.clips) {
    expect(existsSync(resolve(thread, c.path))).toBe(true); // as render resolves a clip's path
  }
  expect(adoptProject(ws, folder).id).toBe(p.id); // adding it again changes nothing
  expect(() => adoptProject(ws, join(root, "nowhere"))).toThrow("isn't a folder");
  ws.close();
});
