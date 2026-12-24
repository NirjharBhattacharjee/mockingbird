import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load, wordList } from "@mockingbird/timeline";
import { git } from "../src/git.ts";
import {
  goBack,
  initProject,
  keep,
  keeping,
  newThread,
  saveVersion,
  versions,
} from "../src/index.ts";

/** A file a thread made keeps its own bytes when the project has another by its name (#572). */

// Each test runs many git commands: about 1 s alone, past Bun's 5 s on a busy machine (#615).
setDefaultTimeout(20_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-names-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project at `Film/` with one clip, saved, and a folder for its threads. */
function project() {
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  const file = join(dir, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(dir);
  saveVersion(dir);
  return { dir, file, home: join(temp(), "threads") };
}

/** A thread that renders `title-motion-1.mp4` holding `bytes` and lays it over the video. */
function rendering(dir: string, home: string, name: string, bytes: string) {
  const t = newThread(dir, name, home);
  writeFileSync(join(t, "title-motion-1.mp4"), bytes);
  edit(join(t, "project.json"), [
    { op: "add", type: "insert", path: "title-motion-1.mp4", from: 0, to: 1 },
  ]);
  return t;
}

/** The bytes the project's saved edit plays over its video. */
const plays = (dir: string) => {
  const path = load(join(dir, "project.json")).project.inserts[0]?.path ?? "";
  return readFileSync(join(dir, path), "utf8");
};

test("two threads' renders by one name each play in the edit kept from them", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "A's render");
  const b = rendering(dir, home, "b", "B's render");
  keep(a, "A");
  const keptA = versions(dir)[0]?.id ?? "";
  keep(b, "B");
  expect(plays(dir)).toBe("B's render");
  expect(readFileSync(join(dir, "title-motion-1.mp4"), "utf8")).toBe("A's render"); // never replaced
  expect(load(join(dir, "project.json")).project.inserts[0]?.path).toMatch(
    /^title-motion-1-[0-9a-f]{8}\.mp4$/,
  );
  expect(keeping(b).keeping).toEqual({ canKeep: false, current: true }); // the thread plays it too
  expect(plays(b)).toBe("B's render");
  goBack(dir, keptA);
  expect(plays(dir)).toBe("A's render"); // an older version still plays its own render
});

test("a thread that renders again and is kept again plays its new render", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "first render");
  keep(a, "A");
  writeFileSync(join(a, "title-motion-1.mp4"), "second render");
  edit(join(a, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  keep(a, "A again");
  expect(plays(dir)).toBe("second render");
  goBack(dir, versions(dir)[1]?.id ?? "");
  expect(plays(dir)).toBe("first render");
});

test("a render with the same bytes as the project's file reuses it", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "one render");
  const b = rendering(dir, home, "b", "one render");
  edit(join(b, "project.json"), [{ op: "add", type: "text", text: "B", from: 0, to: 1 }]);
  keep(a, "A");
  keep(b, "B");
  expect(load(join(dir, "project.json")).project.inserts[0]?.path).toBe("title-motion-1.mp4");
  expect(readdirSync(dir).filter((f) => f.endsWith(".mp4"))).toEqual(["title-motion-1.mp4"]);
});

test("a keep that fails leaves the project's file as it was and takes away its copy", () => {
  const { dir, file, home } = project();
  const a = rendering(dir, home, "a", "A's render");
  const b = rendering(dir, home, "b", "B's render");
  keep(a, "A");
  saveVersion(b);
  const before = readFileSync(file, "utf8");
  const untouched = () => {
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(readdirSync(dir).filter((f) => f.endsWith(".mp4"))).toEqual(["title-motion-1.mp4"]);
    expect(readFileSync(join(dir, "title-motion-1.mp4"), "utf8")).toBe("A's render");
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    expect(plays(b)).toBe("B's render"); // the thread is whole
  };
  git(dir, ["config", "user.name", ""]); // the thread and the project share it
  // Fails saving the thread, renamed render and all.
  expect(() => keep(b, "B")).toThrow(
    "Your latest changes couldn't be saved, so nothing was changed.",
  );
  untouched();
  git(dir, ["config", "user.name", "mockingbird"]);
  // Fails saving the kept version, once the render was copied in: only the project's commits fail.
  git(dir, ["config", "extensions.worktreeConfig", "true"]);
  git(dir, ["config", "--worktree", "user.name", ""]);
  expect(() => keep(b, "B")).toThrow("This edit couldn't be kept, so nothing was changed.");
  untouched();
  git(dir, ["config", "--worktree", "--unset", "user.name"]);
  keep(b, "B");
  expect(plays(dir)).toBe("B's render");
  expect(readFileSync(join(dir, "title-motion-1.mp4"), "utf8")).toBe("A's render");
});

test("words fixed in a render stay fixed once it takes a name of its own", () => {
  const { dir, home } = project();
  const t = newThread(dir, "a", home);
  writeFileSync(join(dir, "voiceover.wav"), "the project's voiceover");
  writeFileSync(join(t, "voiceover.wav"), "the thread's voiceover");
  const file = join(t, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "voiceover.wav", from: 0, to: 4 }]);
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.words = [{ path: "./voiceover.wav", at: 1, word: "mockingbird" }];
  writeFileSync(file, JSON.stringify(json));
  keep(t, "A");
  const kept = load(join(dir, "project.json")).project;
  // As the engine hears: one list for each file, whatever its path's spelling.
  const lists = new Map<string, { start: number; end: number; word: string }[]>();
  const words = (path: string) => {
    const real = join(dir, path);
    const list = lists.get(real) ?? [{ start: 1, end: 2, word: " mocking" }];
    lists.set(real, list);
    return list;
  };
  expect(wordList(kept, "project.json", words)).toContain("\tmockingbird");
});

test("a render kept again and again doesn't grow its name", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "first");
  const b = rendering(dir, home, "b", "taken");
  keep(b, "B");
  keep(a, "A");
  const named = () => load(join(dir, "project.json")).project.inserts[0]?.path ?? "";
  const first = named();
  writeFileSync(join(a, "title-motion-1.mp4"), "second"); // the hard link or the copy's source
  writeFileSync(join(a, first), "second");
  edit(join(a, "project.json"), [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  keep(a, "A again");
  expect(named()).toMatch(/^title-motion-1-[0-9a-f]{8}\.mp4$/);
  expect(named()).not.toBe(first);
  expect(plays(dir)).toBe("second");
});

test("a keep that can't save the thread leaves the thread's project file as it was", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "A's render");
  const b = rendering(dir, home, "b", "B's render");
  keep(a, "A");
  const before = readFileSync(join(b, "project.json"), "utf8");
  git(dir, ["config", "user.name", ""]);
  expect(() => keep(b, "B")).toThrow("so nothing was changed.");
  expect(readFileSync(join(b, "project.json"), "utf8")).toBe(before);
});

test("renders longer than a chunk are told apart by their last byte", () => {
  const { dir, home } = project();
  const long = "x".repeat(3 << 20);
  const a = rendering(dir, home, "a", `${long}a`);
  const b = rendering(dir, home, "b", `${long}b`);
  keep(a, "A");
  keep(b, "B");
  expect(plays(dir)).toBe(`${long}b`);
});

test("a date a name ends in stays when the file takes a name of its own", () => {
  const { dir, home } = project();
  const t = newThread(dir, "a", home);
  writeFileSync(join(dir, "talk-20261217.mp4"), "the project's talk");
  writeFileSync(join(t, "talk-20261217.mp4"), "the thread's talk");
  edit(join(t, "project.json"), [
    { op: "add", type: "insert", path: "talk-20261217.mp4", from: 0, to: 1 },
  ]);
  keep(t, "A");
  expect(load(join(dir, "project.json")).project.inserts[0]?.path).toMatch(
    /^talk-20261217-[0-9a-f]{8}\.mp4$/,
  );
});

test("a file the thread doesn't have is left to the project's and the edit is kept", () => {
  const { dir, home } = project();
  const t = newThread(dir, "a", home);
  writeFileSync(join(dir, "title-motion-1.mp4"), "the project's render");
  edit(join(t, "project.json"), [
    { op: "add", type: "insert", path: "title-motion-1.mp4", from: 0, to: 1 },
  ]);
  keep(t, "A");
  expect(plays(dir)).toBe("the project's render");
});

/** The name a file holding `bytes` takes when `title-motion-1.mp4` is taken. */
const hashed = (bytes: string) =>
  `title-motion-1-${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.mp4`;

test("a keep is refused when the project has other bytes by the hash name", () => {
  const { dir, file, home } = project();
  const a = rendering(dir, home, "a", "A's render");
  const b = rendering(dir, home, "b", "B's render");
  keep(a, "A");
  writeFileSync(join(dir, hashed("B's render")), "something else");
  const before = readFileSync(file, "utf8");
  const thread = readFileSync(join(b, "project.json"), "utf8");
  expect(() => keep(b, "B")).toThrow("so nothing was changed.");
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(readFileSync(join(b, "project.json"), "utf8")).toBe(thread);
  expect(readFileSync(join(dir, hashed("B's render")), "utf8")).toBe("something else");
  expect(existsSync(join(b, hashed("B's render")))).toBe(false);
});

test("a copy cut short on a disk without hard links leaves no part of a file", () => {
  const { dir, home } = project();
  const a = rendering(dir, home, "a", "A's render");
  const b = rendering(dir, home, "b", "B's render");
  keep(a, "A");
  const link = spyOn(fs, "linkSync").mockImplementation(() => {
    throw new Error("ENOTSUP");
  });
  const { writeSync } = fs;
  const copy = spyOn(fs, "writeSync").mockImplementation(((fd: number) => {
    writeSync(fd, "B's");
    throw new Error("ENOSPC");
  }) as never);
  try {
    expect(() => keep(b, "B")).toThrow("so nothing was changed.");
    expect(copy).toHaveBeenCalledTimes(1);
  } finally {
    link.mockRestore();
    copy.mockRestore();
  }
  expect(existsSync(join(b, hashed("B's render")))).toBe(false);
  keep(b, "B");
  expect(plays(dir)).toBe("B's render");
});
