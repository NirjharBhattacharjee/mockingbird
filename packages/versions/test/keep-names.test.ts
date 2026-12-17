import { afterEach, expect, test } from "bun:test";
import {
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
import { edit, load } from "@mockingbird/timeline";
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
  saveVersion(b);
  git(dir, ["config", "user.name", ""]);
  // Fails saving the kept version, once the render was copied in.
  expect(() => keep(b, "B")).toThrow("This edit couldn't be kept, so nothing was changed.");
  untouched();
  git(dir, ["config", "user.name", "mockingbird"]);
  keep(b, "B");
  expect(plays(dir)).toBe("B's render");
  expect(readFileSync(join(dir, "title-motion-1.mp4"), "utf8")).toBe("A's render");
});
