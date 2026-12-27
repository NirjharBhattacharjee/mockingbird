import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import {
  goBack,
  initProject,
  keep,
  keepChanges,
  keeping,
  newThread,
  saveVersion,
  versions,
} from "../src/index.ts";

/** Keeping a thread's edit leaves the videos it never touched as the project has them (#987). */

setDefaultTimeout(20_000); // many git runs each, on a machine that can be busy

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-videos-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const fileOf = (dir: string, name: string) => join(dir, "videos", name, "project.json");
/** Adds a text to the video called `name` in `dir`, making the video if it isn't there, and saves. */
function says(dir: string, name: string, text: string) {
  mkdirSync(dirname(fileOf(dir, name)), { recursive: true });
  edit(fileOf(dir, name), [{ op: "add", type: "text", text, from: 0, to: 1 }]);
  saveVersion(dir);
}
/** What the video called `name` says, or undefined when `dir` hasn't got it. */
const said = (dir: string, name: string) =>
  existsSync(fileOf(dir, name))
    ? load(fileOf(dir, name)).project.texts.map((t) => t.text)
    : undefined;

/** A project with the video Film, and threads a and b started from it. */
function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(dir);
  initProject(dir);
  says(dir, "Film", "start");
  const home = join(temp(), "threads");
  return { dir, home, a: newThread(dir, "a", home), b: newThread(dir, "b", home) };
}
/** What the dialog lists for keeping `thread` now. */
const listed = (thread: string, dir: string) =>
  keepChanges(thread, versions(dir)[0]?.id ?? "root", versions(thread)[0]?.id ?? "").map(
    (c) => c.text,
  );

for (const order of [
  ["a", "b"],
  ["b", "a"],
] as const) {
  test(`two threads each make a video, and ${order.join(" then ")} kept leaves the project both`, () => {
    const { dir, ...threads } = project();
    const [first, second] = order.map((n) => threads[n]) as [string, string];
    says(first, "One", "one");
    writeFileSync(join(first, "videos", "One", "card.html"), "<p>one</p>");
    says(second, "Two", "two");
    keep(first, "First");
    expect(keeping(first).keeping).toEqual({ canKeep: false, current: true });
    // The second starts before the first was kept, and what it keeps is its own video alone.
    expect(keeping(second).keeping).toEqual({ canKeep: true, current: false });
    expect(keeping(second).inVideo).toBeUndefined();
    const changes = listed(second, dir);
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.join("\n")).not.toContain("removed");
    keep(second, "Second");
    expect([said(dir, "One"), said(dir, "Two"), said(dir, "Film")]).toEqual([
      ["one"],
      ["two"],
      ["start"],
    ]);
    expect(existsSync(join(dir, "videos", "One", "card.html"))).toBe(true);
    // Each thread's edit is the project's now, whoever was kept last.
    for (const t of [first, second]) {
      expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
      expect(keeping(t).inVideo).toBe(versions(t)[0]?.id);
    }
    // Kept again after more work, neither puts back an old copy of the other's.
    says(first, "One", "one more");
    keep(first, "First");
    says(second, "Two", "two more");
    keep(second, "Second");
    expect([said(dir, "One"), said(dir, "Two")]).toEqual([
      ["one", "one more"],
      ["two", "two more"],
    ]);
  });
}

test("two threads that changed one video still warn, and keeping replaces it whole", () => {
  const { dir, a, b } = project();
  says(a, "Film", "from a");
  writeFileSync(join(a, "videos", "Film", "card.html"), "<p>a</p>");
  says(a, "One", "one");
  keep(a, "A");
  says(b, "Film", "from b");
  expect(keeping(b).keeping).toEqual({ canKeep: true, current: false, replaces: versions(dir)[0] });
  const changes = listed(b, dir).join("\n");
  expect(changes).toContain("A graphic of video Film removed");
  expect(changes).not.toContain("video One"); // b never touched it, so it isn't listed
  keep(b, "B");
  expect(said(dir, "Film")).toEqual(["start", "from b"]);
  expect(existsSync(join(dir, "videos", "Film", "card.html"))).toBe(false);
  expect(said(dir, "One")).toEqual(["one"]);
  expect(keeping(a).keeping.replaces?.title).toBe("Kept: B");
});

test("going back in the project and keeping the thread again gives the thread's edit", () => {
  const { dir, a, b } = project();
  const start = versions(dir)[0]?.id ?? "";
  says(a, "Film", "from a");
  keep(a, "A");
  goBack(dir, start);
  expect(said(dir, "Film")).toEqual(["start"]);
  expect(keeping(a).keeping.canKeep).toBe(true);
  keep(a, "A again");
  expect(said(dir, "Film")).toEqual(["start", "from a"]);
  // A thread that went back itself keeps having gone back.
  goBack(a, start);
  expect(keeping(a).keeping.canKeep).toBe(true);
  keep(a, "A, back");
  expect(said(dir, "Film")).toEqual(["start"]);
  expect(keeping(b).keeping.canKeep).toBe(false);
});

test("a video a thread deleted goes when it's kept, and one only the project has stays", () => {
  const { dir, a, b } = project();
  says(a, "One", "one");
  keep(a, "A");
  rmSync(join(b, "videos", "Film"), { recursive: true });
  says(b, "Two", "two"); // unsaved until here
  keep(b, "B");
  expect([said(dir, "Film"), said(dir, "One"), said(dir, "Two")]).toEqual([
    undefined,
    ["one"],
    ["two"],
  ]);
});

test("a video at the project's top is told from those in videos/, and unsaved work counts", () => {
  const { dir, a, b } = project();
  edit(join(a, "short.json"), [{ op: "add", type: "text", text: "top", from: 0, to: 1 }]);
  keep(a, "A"); // never saved by hand
  edit(fileOf(b, "Film"), [{ op: "add", type: "text", text: "b", from: 0, to: 1 }]);
  expect(keeping(b).keeping).toEqual({ canKeep: true, current: false });
  keep(b, "B");
  expect(load(join(dir, "short.json")).project.texts.map((t) => t.text)).toEqual(["top"]);
  expect(said(dir, "Film")).toEqual(["start", "b"]);
});

test("a render no edit plays isn't carried, and the clip beside it isn't renamed", () => {
  const { dir, a, b } = project();
  const film = (d: string) => join(d, "videos", "Film");
  writeFileSync(join(film(a), "title.mp4"), "a's");
  edit(fileOf(a, "Film"), [{ op: "add", type: "insert", path: "title.mp4", from: 0, to: 1 }]);
  keep(a, "A");
  const c = newThread(dir, "c", join(temp(), "threads"));
  // One the edit does play is a change to the video, though nothing else in it is (#1048).
  writeFileSync(join(film(c), "title-2.mp4"), "c's own try");
  says(c, "Two", "two");
  keep(c, "C");
  expect(readFileSync(join(film(dir), "title.mp4"), "utf8")).toBe("a's");
  expect(existsSync(join(film(dir), "title-2.mp4"))).toBe(false);
  expect(load(fileOf(dir, "Film")).project.inserts[0]?.path).toBe("title.mp4");
  expect(keeping(b).keeping.canKeep).toBe(false);
});

test("a video left out of a keep stays in the thread, and is taken once it changes again (#1186)", () => {
  const { dir, a } = project();
  says(a, "Film", "calm");
  says(a, "Loud", "loud");
  expect(keeping(a).takes).toEqual(["videos/Film", "videos/Loud"]);
  keep(a, "A", new Set(["videos/Loud"]));
  expect(said(dir, "Film")).toEqual(["start", "calm"]);
  expect(said(dir, "Loud")).toBeUndefined();
  expect(said(a, "Loud")).toEqual(["loud"]);
  // Nothing more to keep, and it isn't called gone from a project it never was in.
  expect(keeping(a).keeping).toEqual({ canKeep: false, current: true });
  // Another video's change doesn't bring it, this time or the next.
  says(a, "Film", "again");
  expect(keeping(a).takes).toBeUndefined();
  keep(a, "A");
  expect(said(dir, "Loud")).toBeUndefined();
  expect(keeping(a).keeping).toEqual({ canKeep: false, current: true });
  says(a, "Loud", "louder");
  expect(keeping(a).keeping.canKeep).toBe(true);
  keep(a, "A");
  expect(said(dir, "Loud")).toEqual(["loud", "louder"]);
});

test("leaving out every video keeps nothing", () => {
  const { dir, a } = project();
  says(a, "Loud", "loud");
  expect(() => keep(a, "A", new Set(["videos/Loud"]))).toThrow("no edit of its own");
  expect(said(dir, "Loud")).toBeUndefined();
});
