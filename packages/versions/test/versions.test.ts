import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { git, gitRunning } from "../src/git.ts";
import {
  changes,
  goBack,
  initProject,
  keep,
  keeping,
  libraryFolders,
  linkLibrary,
  newThread,
  projectOf,
  removeThread,
  saveNow,
  saveVersion,
  threads,
  versions,
} from "../src/index.ts";
import { unlinkLibrary } from "../src/links.ts";

const dirs: string[] = [];
const temp = () => {
  // The native one: on Windows it expands a short (8.3) temp path, as git does.
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-versions-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project folder with two clips, versioned. */
const project = (name = "project.json") => {
  const dir = join(temp(), "My Video");
  mkdirSync(dir);
  const file = join(dir, name);
  edit(file, [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    { op: "add", type: "clip", path: "b.mp4", from: 2, to: 5 },
  ]);
  initProject(dir);
  return { dir, file };
};

test("each save is a version in words, footage stays out, and going back keeps everything", () => {
  const { dir, file } = project();
  writeFileSync(join(dir, "a.mp4"), "not really a video");
  expect(saveVersion(dir)).toBe("2 clips added");
  expect(git(dir, ["ls-files"]).out.trim()).toBe("project.json");

  edit(file, [{ op: "trim", id: "c2", to: 4 }]);
  expect(saveVersion(dir)).toBe("Clip 2 (b.mp4) trimmed 1s shorter: ends 1s earlier");
  expect(saveVersion(dir)).toBeUndefined(); // nothing changed

  writeFileSync(join(dir, "title.html"), "<p>hi</p>");
  expect(saveVersion(dir, "A graphic made")).toBe("A graphic made");
  const [page, trim, first] = versions(dir);
  expect(changes(dir, trim?.id ?? "", page?.id ?? "").map((c) => c.text)).toEqual([
    "A graphic added",
  ]);
  expect(changes(dir, "root", first?.id ?? "").length).toBe(2);

  // Back to the first version: the trim is undone and the page, added since, is gone.
  expect(goBack(dir, first?.id ?? "")).toBe("Went back to: 2 clips added");
  expect(load(file).project.clips[1]?.to).toBe(5);
  expect(existsSync(join(dir, "title.html"))).toBe(false);
  expect(readFileSync(join(dir, "a.mp4"), "utf8")).toBe("not really a video");
  expect(versions(dir).length).toBe(4); // nothing in between was dropped
});

test("what changed names no file: a look, a graphic, a style, by what it is (#405)", () => {
  const { dir } = project();
  saveVersion(dir);
  const video = join(dir, "videos", "QA5 Captions");
  mkdirSync(video, { recursive: true });
  for (const f of ["look.look.js", "title.html", "page.css", "notes.json"]) {
    writeFileSync(join(video, f), "{}");
  }
  saveVersion(dir);
  const [now, was] = versions(dir);
  const said = changes(dir, was?.id ?? "", now?.id ?? "").map((c) => c.text);
  expect(said.sort()).toEqual([
    "A file of video QA5 Captions added",
    "A graphic of video QA5 Captions added",
    "A style of video QA5 Captions added",
    "The look of video QA5 Captions added",
  ]);
  expect(said.join()).not.toMatch(/videos\/|\.js|\.html|\.css|\.json/);
});

test("going back to a going back says what it went back to once (#406)", () => {
  const { dir, file } = project();
  saveVersion(dir);
  edit(file, [{ op: "set", captions: {} }]);
  saveVersion(dir);
  edit(file, [{ op: "trim", id: "c2", to: 4 }]);
  saveVersion(dir);
  const [, captions] = versions(dir);
  expect(goBack(dir, captions?.id ?? "")).toBe("Went back to: Captions turned on");
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  const [, back] = versions(dir);
  expect(goBack(dir, back?.id ?? "")).toBe("Went back to: Captions turned on");
});

test("a change with no wording is still a version", () => {
  const { dir, file } = project();
  saveVersion(dir);
  writeFileSync(file, JSON.stringify(load(file).project)); // the same project on one line
  expect(saveVersion(dir)).toBe("The video changed");
  expect(versions(dir).length).toBe(2);
});

test("a project file with any name, anywhere under the project, is described", () => {
  const dir = join(temp(), "Series");
  const file = join(dir, "videos", "intro", "short.json");
  mkdirSync(join(dir, "footage"), { recursive: true });
  writeFileSync(join(dir, "footage", "a.mp4"), "footage");
  edit(file, [{ op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 }]);
  writeFileSync(join(dirname(file), "short-1.mp4"), "a render beside its project");
  initProject(dir);
  // The tools pass the project file's own folder; the version is the whole project's.
  expect(saveVersion(dirname(file))).toBe("Clip 1 added at 0:00.0 (a.mp4, 0s to 4s)");
  expect(git(dir, ["ls-files"]).out.trim()).toBe("videos/intro/short.json");
  expect(projectOf(dirname(file))).toBe(dir);
  // The frame to show is named from the project folder, not the project file's.
  const [first] = versions(dir);
  expect(changes(dir, "root", first?.id ?? "")[0]?.after).toEqual({
    path: join("footage", "a.mp4"),
    t: 0,
    at: 0,
  });
});

test("a thread gets the sources its project files name, not the renders beside them", () => {
  const dir = join(temp(), "Series");
  const file = join(dir, "videos", "intro", "short.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(join(dirname(file), "take.mp4"), "a source beside its project");
  writeFileSync(join(dirname(file), "short-1.mp4"), "a render beside its project");
  edit(file, [{ op: "add", type: "clip", path: "take.mp4", from: 0, to: 4 }]);
  initProject(dir);
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  expect(readFileSync(join(idea, "videos", "intro", "take.mp4"), "utf8")).toBe(
    "a source beside its project",
  );
  expect(existsSync(join(idea, "videos", "intro", "short-1.mp4"))).toBe(false);
  expect(git(idea, ["status", "--porcelain"]).out).toBe("");
});

test("a page in a project may read its footage and assets, from a thread too", () => {
  const { dir } = project();
  mkdirSync(join(dir, "assets", "pictures"), { recursive: true });
  writeFileSync(join(dir, "assets", "pictures", "logo.png"), "png");
  writeFileSync(join(dir, "title.html"), "<p>hi</p>");
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  // In the thread assets/ is a link, and the gate follows links: the folder to allow is the project's.
  expect(libraryFolders(idea)).toEqual([join(dir, "assets")]);
  expect(realpathSync.native(join(idea, "assets", "pictures", "logo.png"))).toBe(
    join(dir, "assets", "pictures", "logo.png"),
  );
  expect(libraryFolders(dir)).toEqual([join(dir, "assets")]);
  expect(libraryFolders(temp())).toEqual([]); // not a project: nothing more to read
});

test("going back changes nothing when the unsaved work can't be saved first", () => {
  const { dir, file } = project();
  saveVersion(dir);
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  edit(file, [{ op: "add", type: "text", text: "unsaved", from: 0, to: 1 }]);
  const unsaved = readFileSync(file, "utf8");
  const first = versions(dir).at(-1)?.id ?? "";
  writeFileSync(join(dir, ".git", "index.lock"), ""); // another save that never finishes
  expect(() => goBack(dir, first)).toThrow("nothing was changed");
  expect(readFileSync(file, "utf8")).toBe(unsaved);
  rmSync(join(dir, ".git", "index.lock"));
  expect(goBack(dir, first)).toStartWith("Went back to");
  expect(versions(dir).map((v) => v.title)).toContain('Text "unsaved" added at 0:00.0');
}, 15_000);

test("a failure from the versions store is said without its words or a path (#459)", () => {
  expect(() => threads(temp())).toThrow(/^mockingbird couldn't keep versions there\./);
});

test("a thread is its own copy outside .git, sharing the project's footage", () => {
  const { dir, file } = project();
  const home = join(temp(), "threads");
  mkdirSync(join(dir, "footage"));
  writeFileSync(join(dir, "footage", "a.mp4"), "footage");
  writeFileSync(join(dir, "b.mp4"), "beside the project");
  mkdirSync(join(dir, "renders"));
  saveVersion(dir);

  const idea = newThread(dir, "idea", home);
  expect(idea.startsWith(home)).toBe(true);
  expect(idea).not.toContain(".git");
  expect(idea.startsWith(dir)).toBe(false);
  expect(threads(dir).map((t) => t.name)).toEqual(["main", "idea"]);

  // Footage is linked as a folder, so a file added later is there too.
  expect(lstatSync(join(idea, "footage")).isSymbolicLink()).toBe(true);
  writeFileSync(join(dir, "footage", "later.mp4"), "added after the thread");
  expect(readFileSync(join(idea, "footage", "later.mp4"), "utf8")).toBe("added after the thread");
  expect(readFileSync(join(idea, "b.mp4"), "utf8")).toBe("beside the project");
  expect(existsSync(join(idea, "renders"))).toBe(false); // each thread renders into its own

  // A file added at the top of the project later needs the links run again.
  writeFileSync(join(dir, "c.mp4"), "new source");
  linkLibrary(dir, idea);
  expect(readFileSync(join(idea, "c.mp4"), "utf8")).toBe("new source");

  // Editing the thread leaves the project as it was, and saves in the thread.
  edit(join(idea, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  expect(saveVersion(idea)).toBe('Text "Hi" added at 0:00.0');
  expect(git(idea, ["status", "--porcelain"]).out).toBe(""); // the links aren't versioned
  expect(load(file).project.texts).toEqual([]);
  expect(versions(idea).length).toBe(2);
  expect(versions(dir).length).toBe(1);
  expect(() => newThread(dir, "idea", home)).toThrow("already a thread");
});

test("deleting a thread takes its folder and versions, never the project's or a library file (#410)", async () => {
  const { dir, file } = project();
  const home = join(temp(), "threads");
  mkdirSync(join(dir, "footage"));
  writeFileSync(join(dir, "footage", "a.mp4"), "footage");
  writeFileSync(join(dir, "b.mp4"), "beside the project");
  saveVersion(dir);
  const idea = newThread(dir, "idea", home);
  const other = newThread(dir, "other", home);
  edit(join(idea, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  saveVersion(idea);

  // The project folder itself isn't a thread, and neither is a branch git lists no thread on.
  git(dir, ["branch", "feature"]);
  await expect(removeThread(dir, "main")).rejects.toThrow('No thread called "main".');
  await expect(removeThread(dir, "feature")).rejects.toThrow('No thread called "feature".');
  expect(git(dir, ["branch", "--list", "feature"]).out).not.toBe("");
  // A name with nothing left is already deleted (#443).
  await removeThread(dir, "nope");
  expect(existsSync(file)).toBe(true);

  await removeThread(dir, "idea");
  expect(existsSync(idea)).toBe(false);
  expect(threads(dir).map((t) => t.name)).toEqual(["main", "other"]);
  expect(git(dir, ["branch", "--list", "idea"]).out).toBe("");
  // The links went, and what they pointed at stayed.
  expect(readFileSync(join(dir, "footage", "a.mp4"), "utf8")).toBe("footage");
  expect(readFileSync(join(dir, "b.mp4"), "utf8")).toBe("beside the project");
  expect(versions(dir).length).toBe(1);
  expect(existsSync(join(other, "project.json"))).toBe(true);

  // A thread whose folder is already gone is still deleted.
  rmSync(other, { recursive: true, force: true });
  await removeThread(dir, "other");
  expect(threads(dir).map((t) => t.name)).toEqual(["main"]);
});

test("deleting one of two threads whose folders are gone leaves the other deletable", async () => {
  const { dir } = project();
  saveVersion(dir);
  const home = join(temp(), "threads");
  const a = newThread(dir, "a", home);
  const b = newThread(dir, "b", home);
  rmSync(a, { recursive: true, force: true });
  rmSync(b, { recursive: true, force: true });
  await removeThread(dir, "a");
  expect(threads(dir).map((t) => t.name)).toEqual(["main", "b"]);
  await removeThread(dir, "b");
  expect(threads(dir).map((t) => t.name)).toEqual(["main"]);
  expect(git(dir, ["branch", "--list", "a", "b"]).out).toBe("");
});

test("a delete cut short after the folder went finishes on the next try", async () => {
  const { dir } = project();
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  // A lock left on the branch: its folder goes, the branch can't.
  const lock = join(dir, ".git", "refs", "heads", "idea.lock");
  writeFileSync(lock, "");
  await expect(removeThread(dir, "idea")).rejects.toThrow();
  expect(existsSync(idea)).toBe(false);
  rmSync(lock);
  await removeThread(dir, "idea");
  expect(git(dir, ["branch", "--list", "idea"]).out).toBe("");
  expect(git(dir, ["config", "--get", "branch.idea.mockingbirdDeleting"]).out).toBe("");
});

test("every link in a thread goes before its folder, a deep one too, never what it points at (#442)", async () => {
  const { dir } = project();
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  const outside = join(temp(), "clips");
  mkdirSync(outside);
  writeFileSync(join(outside, "a.mp4"), "footage");
  mkdirSync(join(idea, "videos", "intro"), { recursive: true });
  const deep = join(idea, "videos", "intro", "clips");
  symlinkSync(outside, deep, "junction");
  unlinkLibrary(idea);
  expect(lstatSync(deep, { throwIfNoEntry: false })).toBeUndefined();
  symlinkSync(outside, deep, "junction");
  await removeThread(dir, "idea");
  expect(existsSync(idea)).toBe(false);
  expect(readFileSync(join(outside, "a.mp4"), "utf8")).toBe("footage");
});

test("a thread whose branch was deleted some other way is still removed, by its folder (#442)", async () => {
  const { dir } = project();
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  git(idea, ["checkout", "-q", "--detach"]);
  git(dir, ["branch", "-D", "idea"]);
  await removeThread(dir, "idea", idea);
  expect(existsSync(idea)).toBe(false);
  expect(git(dir, ["worktree", "list"]).out).not.toContain(idea);
  expect(git(dir, ["config", "--get", "branch.idea.mockingbirdDeleting"]).out).toBe("");
});

test("never a project: someone's own repository, the temp folder, a folder with no project", () => {
  const outer = temp();
  git(outer, ["init", "-q"]);
  const inner = join(outer, "video");
  mkdirSync(inner);
  expect(() => initProject(inner)).toThrow("inside another repository");
  expect(existsSync(join(inner, ".git"))).toBe(false);
  expect(() => initProject(tmpdir())).toThrow("more than one thing");
  // A folder nobody made a project is left alone by a save.
  const plain = temp();
  writeFileSync(join(plain, "project.json"), "{}");
  expect(saveVersion(plain)).toBeUndefined();
  expect(saveNow(inner)).toBeUndefined();
  expect(existsSync(join(plain, ".git"))).toBe(false);
});

test("bad thread names and versions are refused before git sees them", () => {
  const { dir } = project();
  saveVersion(dir);
  expect(() => newThread(dir, "--force", temp())).toThrow("isn't a thread name");
  expect(() => newThread(dir, "a/b", temp())).toThrow("isn't a thread name");
  expect(() => goBack(dir, "HEAD~1")).toThrow("isn't a version");
  expect(() => changes(dir, "root", "--output=x")).toThrow("isn't a version");
});

test("keeping a thread's edit makes it the project's, as a version that can be gone back from", () => {
  const { dir, file } = project();
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  expect(keeping(idea).keeping.canKeep).toBe(false);
  edit(join(idea, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  writeFileSync(join(idea, "title.html"), "<p>hi</p>"); // unsaved, and still kept
  expect(keeping(idea).keeping.canKeep).toBe(true); // unsaved work counts: keeping saves it first
  // A picture made in the thread and laid over the video is in no version, and goes along.
  writeFileSync(join(idea, "title-motion-1.mp4"), "made here");
  edit(join(idea, "project.json"), [
    { op: "add", type: "insert", path: "title-motion-1.mp4", from: 0, to: 1 },
  ]);
  edit(file, [{ op: "trim", id: "c2", to: 4 }]); // unsaved in the project

  expect(keep(idea, "Add a title")).toBe("Kept: Add a title");
  expect(load(file).project.texts.map((t) => t.text)).toEqual(["Hi"]);
  expect(load(file).project.clips[1]?.to).toBe(5); // the thread's edit, whole
  expect(existsSync(join(dir, "title.html"))).toBe(true);
  expect(readFileSync(join(dir, "title-motion-1.mp4"), "utf8")).toBe("made here");
  expect(keeping(idea).keeping).toEqual({ canKeep: false, current: true });
  const [kept, trim] = versions(dir);
  expect(kept?.title).toBe("Kept: Add a title");
  expect(trim?.title).toStartWith("Clip 2 (b.mp4) trimmed"); // the project's own work was saved first
  expect(goBack(dir, trim?.id ?? "")).toStartWith("Went back to");
  expect(load(file).project.texts).toEqual([]);
  expect(load(file).project.inserts).toEqual([]);
  expect(keeping(idea).keeping.canKeep).toBe(true);
  expect(keep(idea, "Again")).toBe("Kept: Again");
  expect(keep(idea, "Again")).toBe("Already the project's edit.");
});

test("keeping over another thread's kept edit says which version it replaces (#421)", () => {
  const { dir, file } = project();
  saveVersion(dir);
  const home = join(temp(), "threads");
  // A builds an edit and keeps it.
  const a = newThread(dir, "a", home);
  const fileA = join(a, "project.json");
  edit(fileA, [{ op: "add", type: "text", text: "A", from: 0, to: 1 }]);
  saveVersion(a);
  expect(keeping(a).keeping.replaces).toBeUndefined(); // the project's edit is the one A started from
  keep(a, "A");
  // C starts from A's kept edit: nothing of its own yet, so nothing to keep.
  const c = newThread(dir, "c", home);
  expect(keeping(c).keeping).toEqual({ canKeep: false, current: false });
  expect(() => keep(c, "C")).toThrow("no edit of its own");
  edit(join(c, "project.json"), [
    { op: "set", id: "t1", text: "C" },
    { op: "remove", id: "c2" },
  ]);
  saveVersion(c);
  expect(keeping(c).keeping.replaces).toBeUndefined(); // A's kept edit is where C started
  keep(c, "C");
  // Back in A, the video is C's now: keeping A replaces it, and says so.
  expect(keeping(a).keeping).toEqual({ canKeep: true, current: false, replaces: versions(dir)[0] });
  expect(keeping(a).keeping.replaces?.title).toBe("Kept: C");
  edit(fileA, [{ op: "set", id: "t1", text: "A2" }]);
  saveVersion(a);
  expect(keeping(a).keeping.replaces?.title).toBe("Kept: C");
  keep(a, "A");
  expect(load(file).project.texts[0]?.text).toBe("A2");
  expect(keeping(a).keeping).toEqual({ canKeep: false, current: true });
  expect(keeping(c).keeping.replaces?.title).toBe("Kept: A");
  // Unsaved work in the project isn't A's edit: keeping A would save it and replace it.
  edit(file, [{ op: "trim", id: "c1", to: 1 }]);
  expect(keeping(a).keeping).toEqual({ canKeep: true, current: false });
});

test("a thread with nothing of its own never offers to keep, even once the video moved on (#421)", () => {
  const { dir } = project();
  saveVersion(dir);
  const home = join(temp(), "threads");
  const empty = newThread(dir, "empty", home);
  const other = newThread(dir, "other", home);
  edit(join(other, "project.json"), [{ op: "remove", id: "c1" }]);
  saveVersion(other);
  keep(other, "Other");
  // Keeping the empty thread would put the old edit back over the other one's.
  expect(keeping(empty).keeping).toEqual({ canKeep: false, current: false });
  expect(() => keep(empty, "Empty")).toThrow("no edit of its own");
});

test("a thread knows which of its versions the video is now, if any (#441)", () => {
  const { dir, file } = project();
  saveVersion(dir);
  const home = join(temp(), "threads");
  const a = newThread(dir, "a", home);
  const [start] = versions(a);
  expect(keeping(a).inVideo).toBe(start?.id); // where it started from
  edit(join(a, "project.json"), [{ op: "add", type: "text", text: "A", from: 0, to: 1 }]);
  saveVersion(a);
  expect(keeping(a).inVideo).toBe(start?.id);
  keep(a, "A");
  expect(keeping(a).inVideo).toBe(versions(a)[0]?.id);
  // Another thread's kept edit is none of A's.
  const c = newThread(dir, "c", home);
  edit(join(c, "project.json"), [{ op: "remove", id: "c2" }]);
  saveVersion(c);
  keep(c, "C");
  expect(keeping(a).inVideo).toBeUndefined();
  expect(keeping(c).inVideo).toBe(versions(c)[0]?.id);
  // Unsaved work in the project is in no version.
  edit(file, [{ op: "trim", id: "c1", to: 1 }]);
  expect(keeping(c).inVideo).toBeUndefined();
});

test("a control character in a title's words or a note doesn't stop a version being saved", () => {
  const { dir, file } = project();
  saveVersion(dir);
  edit(file, [{ op: "add", type: "text", text: "bad\u0000 one", from: 0, to: 1 }]);
  expect(saveVersion(dir)).toBe('Text "bad one" added at 0:00.0');
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  expect(saveVersion(dir, "Kept: odd\u0000 name\u0007")).toBe("Kept: odd name");
  expect(versions(dir)[0]?.title).toBe("Kept: odd name");
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("keeping changes nothing in the project when its version can't be saved", () => {
  const { dir, file } = project();
  saveVersion(dir);
  const idea = newThread(dir, "idea", join(temp(), "threads"));
  edit(join(idea, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  saveVersion(idea);
  // A picture made in the thread, which keeping copies into the project folder.
  mkdirSync(join(idea, "made", "here"), { recursive: true });
  writeFileSync(join(idea, "made", "here", "title-motion-1.mp4"), "made here");
  edit(join(idea, "project.json"), [
    { op: "add", type: "insert", path: "made/here/title-motion-1.mp4", from: 0, to: 1 },
  ]);
  saveVersion(idea);
  writeFileSync(join(dir, "b.mp4"), "the project's own");
  const before = readFileSync(file, "utf8");
  // As git for Windows sets it for everyone: a file put back mustn't come back with CRLF.
  git(dir, ["config", "core.autocrlf", "true"]);
  // Both folders are saved already; only the kept version itself fails to save.
  git(dir, ["config", "user.name", ""]);
  const error = (() => {
    try {
      keep(idea, "Add a title");
    } catch (e) {
      return (e as Error).message;
    }
  })();
  expect(error).toBe("This edit couldn't be kept, so nothing was changed.");
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(existsSync(join(dir, "made"))).toBe(false); // what keeping copied is gone, folders too
  expect(readFileSync(join(dir, "b.mp4"), "utf8")).toBe("the project's own"); // what was there stays
  git(dir, ["config", "user.name", "mockingbird"]);
  expect(keep(idea, "Add a title")).toBe("Kept: Add a title");
});

/** The lock a killed `git commit` leaves, `age` seconds old. */
const leftLock = (dir: string, age: number) => {
  const lock = join(dir, ".git", "index.lock");
  writeFileSync(lock, "");
  const then = new Date(Date.now() - age * 1000);
  utimesSync(lock, then, then);
  return lock;
};

test("a lock a killed git left is removed, and the version saves", () => {
  const { dir, file } = project();
  saveNow(dir);
  edit(file, [{ op: "remove", id: "c2" }]);
  const lock = leftLock(dir, 60);
  // No process list from this machine: an IDE or agent may be running git.
  expect(saveNow(dir, undefined, () => "")).toBeDefined();
  expect(existsSync(lock)).toBe(false);
  expect(versions(dir)).toHaveLength(2);
});

/** `gitRunning` on a canned `ps`: each process is its program's path and its arguments. */
const running = (...list: [program: string, args: string][]) =>
  gitRunning(
    (cmd) => list.map((p, i) => ` ${i + 1} ${p[cmd.includes("comm=") ? 0 : 1]}`).join("\n"),
    false,
  );

test("a git whose arguments mention a daemon counts as running", () => {
  expect(running(["/usr/bin/git", "/usr/bin/git -C /Films/daemon-doc commit"])).toBe(true);
  expect(running(["git", "git commit -m /git fsmonitor--daemon"])).toBe(true);
});

test("a git installed under a path with a space counts as running", () => {
  const path = "/Applications/GitHub Desktop.app/Contents/Resources/app/git/bin/git";
  expect(running([path, `${path} status`])).toBe(true);
  expect(running([path, `${path} fsmonitor--daemon run --detach`])).toBe(false);
});

test("git's helpers and Windows' list count; other programs don't, and no list means running", () => {
  expect(running(["git-remote-http", "git-remote-http origin"])).toBe(true);
  expect(running(["/usr/bin/vim", "vim /usr/bin/git"])).toBe(false);
  expect(gitRunning(() => '"git.exe","12","Console","1","9,000 K"\r\n', true)).toBe(true);
  expect(gitRunning(() => '"gitk-ui.exe","12","Console","1","9,000 K"\r\n', true)).toBe(false);
  const broken = () => {
    throw new Error("no ps");
  };
  expect(gitRunning(broken, false)).toBe(true);
});

test("a stale lock is left to the engine already recovering it", () => {
  const { dir } = project();
  saveNow(dir);
  writeFileSync(join(dir, "new.json"), "{}");
  const lock = leftLock(dir, 60);
  // Another engine mid-recovery: it may be about to remove this lock and take a new one.
  const other = new Database(`${lock}.recovery`);
  other.run("BEGIN EXCLUSIVE");
  expect(() => saveNow(dir, undefined, () => "")).toThrow("couldn't keep versions");
  expect(existsSync(lock)).toBe(true);
  other.close(); // as when its process ends
  expect(saveNow(dir, undefined, () => "")).toBeDefined();
}, 15_000);

test("a lock that may be in use is kept: a new one, or any while git runs", async () => {
  const { dir } = project();
  const lock = leftLock(dir, 0);
  expect(() => saveNow(dir)).toThrow("couldn't keep versions");
  expect(existsSync(lock)).toBe(true);

  leftLock(dir, 60);
  // A git that stays running until its input is closed.
  const other = Bun.spawn(["git", "-C", dir, "cat-file", "--batch"], {
    stdin: "pipe",
    stdout: "ignore",
  });
  try {
    expect(() => saveNow(dir)).toThrow("couldn't keep versions");
    expect(existsSync(lock)).toBe(true);
  } finally {
    other.stdin.end();
    await other.exited;
  }
}, 15_000);
