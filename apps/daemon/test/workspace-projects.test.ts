import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { newThread, projectId, threads, versions } from "@mockingbird/versions";
import { adoptProject } from "../src/workspace/adopt.ts";
import { importFile, kindOf, library } from "../src/workspace/library.ts";
import {
  addVideo,
  createProject,
  findProject,
  threadsHome,
  videos,
  workspaceDb,
} from "../src/workspace/projects.ts";
import { Refuse } from "../src/workspace/runs.ts";

const FIXTURE = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "hello.wav");

const dirs: string[] = [];
const temp = () => {
  // The native one: on Windows it expands a short (8.3) temp path, as git does.
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-projects-")));
  dirs.push(d);
  return d;
};
/** Every database a test opened: closed even when a check failed, so Windows can remove its folder. */
const open: { close(): void }[] = [];
const db = (home: string) => {
  const ws = workspaceDb(home);
  open.push(ws);
  return ws;
};
afterEach(() => {
  for (const ws of open.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a new project has its folders, a first video and a version, and is listed", () => {
  const home = temp();
  const ws = db(home);
  const p = createProject(ws, "My: Launch / Video", temp());
  expect(p.name).toBe("My Launch Video");
  for (const f of ["footage", "assets/fonts", "assets/pictures", "assets/music", "renders"]) {
    expect(statSync(join(p.dir, f)).isDirectory()).toBe(true);
  }
  expect(videos(p.dir)).toEqual([
    { name: "My Launch Video", file: join(p.dir, "videos", "My Launch Video", "project.json") },
  ]);
  expect(versions(p.dir).map((v) => v.title)).toEqual(["Video My Launch Video added"]);
  expect(ws.projects().map((x) => x.id)).toEqual([p.id]);
  expect(findProject(ws, "my launch video").dir).toBe(p.dir);
  // Said without the folder's path (#412).
  const taken = () => createProject(ws, "My Launch Video", join(p.dir, ".."));
  expect(taken).toThrow(
    new Error(
      "There's already a folder called My Launch Video. Pick another name, or open that folder.",
    ),
  );
  // Inside a project, a new one would be a video of that project instead.
  const inside = () => createProject(ws, "Child", join(p.dir, "footage"));
  expect(inside).toThrow(Refuse);
  expect(inside).toThrow(`That folder is inside the project ${basename(p.dir)}.`);
  expect(inside).not.toThrow(p.dir);
  expect(existsSync(join(p.dir, "footage", "Child"))).toBe(false);
  expect(existsSync(join(home, "workspace.db"))).toBe(true);
});

test("a name or a video that can't be made is a refusal in words, not an error to log", () => {
  const ws = db(temp());
  const p = createProject(ws, "Names", temp());
  const refused = (run: () => unknown, message: string) => {
    expect(run).toThrow(Refuse);
    expect(run).toThrow(message);
  };
  refused(() => createProject(ws, "///", temp()), "Give the project a name.");
  refused(() => addVideo(p.dir, ":::"), "Give the video a name.");
  refused(() => addVideo(p.dir, "Names"), "There's already a video called Names.");
});

test("a name too long for a folder is refused in words, and nothing is made (#412)", () => {
  const ws = db(temp());
  const parent = temp();
  const tooLong = new Error("That name is too long. Use a shorter one.");
  expect(() => createProject(ws, "Very long name ".repeat(20), parent)).toThrow(tooLong);
  // Each é is two bytes: 130 letters is 260 bytes, over what a folder's name takes.
  expect(() => createProject(ws, "é".repeat(130), parent)).toThrow(tooLong);
  expect(readdirSync(parent)).toEqual([]);
  // A name a folder takes, in a place whose whole path is longer than the system takes.
  if (process.platform !== "win32") {
    const deep = join(parent, ...Array.from({ length: 30 }, () => "d".repeat(200)));
    expect(() => createProject(ws, "Trip", deep)).toThrow(tooLong);
  }
  expect(ws.projects()).toEqual([]);
});

test("the project opened last lists first, and an archived one is left out", () => {
  const ws = db(temp());
  const parent = temp();
  const a = createProject(ws, "A", parent);
  const b = createProject(ws, "B", parent);
  ws.openProject(a.id);
  expect(ws.projects()[0]?.id).toBe(a.id);
  ws.archiveProject(a.id, true);
  expect(ws.projects().map((p) => p.id)).toEqual([b.id]);
  expect(ws.projects(true).length).toBe(2);
  expect(existsSync(a.dir)).toBe(true); // archiving never touches the folder
});

test("importing sorts by type, never writes over a file, and the copy is read-only", async () => {
  const ws = db(temp());
  const p = createProject(ws, "Imports", temp());
  const from = temp();
  writeFileSync(join(from, "take.mp4"), "first take");
  writeFileSync(join(from, "Inter.ttf"), "a font");
  writeFileSync(join(from, "logo.png"), "a picture");

  expect(await importFile(p.dir, join(from, "take.mp4"))).toEqual({
    kind: "footage",
    path: join("footage", "take.mp4"),
  });
  expect((await importFile(p.dir, join(from, "Inter.ttf"))).path).toBe(
    join("assets", "fonts", "Inter.ttf"),
  );
  expect((await importFile(p.dir, join(from, "logo.png"))).path).toBe(
    join("assets", "pictures", "logo.png"),
  );
  // A sound is music, unless the import says it's footage (a voiceover).
  expect((await importFile(p.dir, FIXTURE)).path).toBe(join("assets", "music", "hello.wav"));
  expect((await importFile(p.dir, FIXTURE, { as: "footage" })).path).toBe(
    join("footage", "hello.wav"),
  );

  // The same file again is the one already there; a different one with its name gets a number.
  expect((await importFile(p.dir, join(from, "take.mp4"))).path).toBe(join("footage", "take.mp4"));
  writeFileSync(join(from, "take.mp4"), "second take, longer");
  expect((await importFile(p.dir, join(from, "take.mp4"))).path).toBe(
    join("footage", "take-2.mp4"),
  );
  expect(readFileSync(join(p.dir, "footage", "take.mp4"), "utf8")).toBe("first take");

  expect(statSync(join(p.dir, "footage", "take.mp4")).mode & 0o222).toBe(0);
  await expect(importFile(p.dir, join(from, "notes.xyz"))).rejects.toThrow("isn't a file");
  writeFileSync(join(from, "notes.xyz"), "?");
  await expect(importFile(p.dir, join(from, "notes.xyz"))).rejects.toThrow("can't tell what");
  expect(kindOf("A.MOV")).toBe("footage");

  // A link leaves the file where it is.
  writeFileSync(join(from, "big.mov"), "big");
  await importFile(p.dir, join(from, "big.mov"), { link: true });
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
});

test("a different file of the same name, size and first megabyte is still a new file (#570)", async () => {
  const ws = db(temp());
  const p = createProject(ws, "Takes", temp());
  const from = temp();
  const take = (last: string) =>
    writeFileSync(
      join(from, "take.mov"),
      Buffer.concat([Buffer.alloc(1 << 20, 7), Buffer.from(last)]),
    );
  take("one");
  expect((await importFile(p.dir, join(from, "take.mov"))).path).toBe(join("footage", "take.mov"));
  take("two");
  const then = 1_700_000_000; // a whole second, so it can be set again exactly
  utimesSync(join(from, "take.mov"), then, then);
  expect((await importFile(p.dir, join(from, "take.mov"))).path).toBe(
    join("footage", "take-2.mov"),
  );
  // The same bytes again are the file already there.
  expect((await importFile(p.dir, join(from, "take.mov"))).path).toBe(
    join("footage", "take-2.mov"),
  );
  // The first take back, its time kept as `cp -p` keeps it: its bytes are read again.
  take("one");
  utimesSync(join(from, "take.mov"), then, then);
  expect((await importFile(p.dir, join(from, "take.mov"))).path).toBe(join("footage", "take.mov"));
});

test("on a disk with no inode or change time, a file's hash is read again each time (#619)", async () => {
  const ws = db(temp());
  const p = createProject(ws, "Takes", temp());
  const from = temp();
  const file = join(from, "take.mov");
  const take = (last: string) => {
    writeFileSync(file, Buffer.concat([Buffer.alloc(1 << 20, 7), Buffer.from(last)]));
    utimesSync(file, 1_700_000_000, 1_700_000_000); // `cp -p`: the same time every take
  };
  // What some network and FAT disks say: every file's inode and change time are 0.
  const real = fs.statSync;
  const stat = spyOn(fs, "statSync").mockImplementation(((...a: Parameters<typeof real>) => {
    const s = real(...a);
    if (s) Object.assign(s, { ino: 0, ctimeMs: 0 });
    return s;
  }) as typeof real);
  try {
    take("one");
    expect((await importFile(p.dir, file)).path).toBe(join("footage", "take.mov"));
    take("two");
    expect((await importFile(p.dir, file)).path).toBe(join("footage", "take-2.mov"));
    // Same path, size and time as the second take: only reading it again tells them apart.
    take("one");
    expect((await importFile(p.dir, file)).path).toBe(join("footage", "take.mov"));
  } finally {
    stat.mockRestore();
  }
});

test("a library file removed while it's compared is brought in again, not named (#570)", async () => {
  const ws = db(temp());
  const p = createProject(ws, "Takes", temp());
  const from = temp();
  writeFileSync(join(from, "take.mov"), "a take");
  await importFile(p.dir, join(from, "take.mov"));
  const again = importFile(p.dir, join(from, "take.mov"));
  rmSync(join(p.dir, "footage", "take.mov")); // another page removes it meanwhile
  expect((await again).path).toBe(join("footage", "take.mov"));
  expect(readFileSync(join(p.dir, "footage", "take.mov"), "utf8")).toBe("a take");
});

test("a thread reads footage imported after it was made", async () => {
  const home = temp();
  const ws = db(home);
  const p = createProject(ws, "Threads", temp());
  const thread = newThread(p.dir, "idea", threadsHome(home));
  const { path } = await importFile(p.dir, FIXTURE, { as: "footage" });
  expect(statSync(join(thread, path)).size).toBe(statSync(FIXTURE).size);
});

test("adding a folder as it is versions it, and paths outside it still resolve from a thread", () => {
  const home = temp();
  const ws = db(home);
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
});

test("a moved project is the same project, and a copy of one is its own", () => {
  const ws = db(temp());
  const parent = temp();
  const p = createProject(ws, "Trip", parent);
  writeFileSync(join(p.dir, "footage", "a.mp4"), "footage");
  const idea = newThread(p.dir, "idea", threadsHome(temp()));

  const moved = join(parent, "Trip 2026");
  renameSync(p.dir, moved);
  const again = adoptProject(ws, moved);
  expect({ id: again.id, dir: again.dir }).toEqual({ id: p.id, dir: moved });
  expect(ws.projects().length).toBe(1);
  // Its thread follows it: versions still read, and footage is found at the new place.
  expect(versions(idea).length).toBe(1);
  expect(readFileSync(join(idea, "footage", "a.mp4"), "utf8")).toBe("footage");

  const copy = join(parent, "Trip copy");
  cpSync(moved, copy, { recursive: true });
  const second = adoptProject(ws, copy);
  expect(second.id).not.toBe(p.id);
  expect(ws.projects().length).toBe(2);
  expect(versions(idea).length).toBe(1); // the original's thread is untouched
});

test("a folder named like a project file, or a link to nothing, is skipped and never followed", async () => {
  const ws = db(temp());
  const folder = join(temp(), "Old");
  const outside = join(temp(), "elsewhere.wav");
  mkdirSync(join(folder, "backup.json"), { recursive: true });
  symlinkSync(join(folder, "gone.json"), join(folder, "broken.json"));
  mkdirSync(join(folder, "assets", "music"), { recursive: true });
  symlinkSync(outside, join(folder, "assets", "music", "hello.wav"));
  edit(join(folder, "project.json"), []);
  const p = adoptProject(ws, folder);
  expect(videos(p.dir).map((v) => v.name)).toEqual(["project"]);
  // The name is held by a link to nothing: the import takes another name, and writes nothing outside.
  expect(await importFile(p.dir, FIXTURE)).toEqual({
    kind: "music",
    path: join("assets", "music", "hello-2.wav"),
  });
  expect(existsSync(outside)).toBe(false);
});

test("opening a folder inside a project is that project, and its threads stay (#410)", () => {
  const ws = db(temp());
  const p = createProject(ws, "Trip", temp());
  const idea = newThread(p.dir, "idea", threadsHome(temp()));
  const again = adoptProject(ws, join(p.dir, "footage"));
  expect(again.id).toBe(p.id);
  expect(ws.projects().length).toBe(1);
  // The project keeps its id and its thread: nothing was taken for a copy.
  expect(projectId(p.dir)).toBe(p.id);
  expect(threads(p.dir).map((t) => t.dir)).toEqual([p.dir, idea]);
});

test("a thread's own folder, opened as a project, is refused in words and nothing changes (#443)", () => {
  const home = temp();
  const ws = db(home);
  const p = createProject(ws, "Film", temp());
  const dir = newThread(p.dir, "one", threadsHome(home));
  for (const folder of [dir, join(dir, "videos")]) {
    expect(() => adoptProject(ws, folder)).toThrow(
      "That folder belongs to one of your threads. Open the project's own folder instead.",
    );
  }
  expect(projectId(p.dir)).toBe(p.id);
  expect(ws.projects(true).map((x) => x.id)).toEqual([p.id]);
});
