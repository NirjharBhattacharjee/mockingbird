import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import { gitFolder } from "../src/holds.ts";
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

/** A keep takes the videos a thread changed since its last one, never an older copy of the rest (#1048). */

setDefaultTimeout(30_000); // many git runs each

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-since-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const at = (dir: string, ...path: string[]) => join(dir, "videos", ...path);
const fileOf = (dir: string, name: string) => at(dir, name, "project.json");
function says(dir: string, name: string, text: string) {
  mkdirSync(dirname(fileOf(dir, name)), { recursive: true });
  edit(fileOf(dir, name), [{ op: "add", type: "text", text, from: 0, to: 1 }]);
  saveVersion(dir);
}
const said = (dir: string, name: string) =>
  existsSync(fileOf(dir, name))
    ? load(fileOf(dir, name)).project.texts.map((t) => t.text)
    : undefined;
const listed = (thread: string, dir: string) =>
  keepChanges(thread, versions(dir)[0]?.id ?? "root", versions(thread)[0]?.id ?? "")
    .map((c) => c.text)
    .join("\n");
const noteOf = (thread: string) => join(gitFolder(thread), "mockingbird-kept.json");

/** A project with videos A and B, and threads one and two; `a` runs before thread two changes A. */
function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(dir);
  initProject(dir);
  says(dir, "A", "start");
  says(dir, "B", "start");
  const home = join(temp(), "threads");
  const thread = (name: string, from?: string) => newThread(dir, name, home, from);
  return { dir, thread, one: thread("one"), two: thread("two") };
}
/** Thread one has kept A, and thread two has changed it since and kept it. */
function replaced(before: (dir: string) => void = () => {}) {
  const p = project();
  before(p.one);
  says(p.one, "A", "one's");
  keep(p.one, "One");
  says(p.two, "A", "two's");
  keep(p.two, "Two");
  return p;
}
const ONE = ["start", "one's"];
const TWO = ["start", "two's"];

test("one keeps A, two changes and keeps it, one changes B: the project has both, and A isn't listed", () => {
  const { dir, one } = replaced();
  says(one, "B", "one's");
  expect(keeping(one).keeping).toEqual({ canKeep: true, current: false, left: ["videos/A"] });
  expect(listed(one, dir)).toBe('Text "one\'s" added at 0:00.0');
  keep(one, "One again");
  expect([said(dir, "A"), said(dir, "B")]).toEqual([TWO, ONE]);
  // Kept, it's the current one, and says still that A isn't this thread's.
  expect(keeping(one).keeping).toEqual({ canKeep: false, current: true, left: ["videos/A"] });
  // Unsaved work is told apart the same way.
  edit(fileOf(one, "B"), [{ op: "add", type: "text", text: "more", from: 0, to: 1 }]);
  expect(keeping(one).keeping.replaces).toBeUndefined();
  keep(one, "One, a third time");
  expect([said(dir, "A"), said(dir, "B")]).toEqual([TWO, [...ONE, "more"]]);
});

test("a video both changed since one's last keep still warns, and is replaced whole", () => {
  const { dir, one } = replaced();
  says(one, "A", "one's, more");
  expect(keeping(one).keeping).toEqual({
    ...{ canKeep: true, current: false, replaces: versions(dir)[0] },
  });
  expect(listed(one, dir)).toContain("one's");
  keep(one, "One again");
  expect(said(dir, "A")).toEqual([...ONE, "one's, more"]);
});

test("with nothing changed since, a thread another one replaced can still be kept, with the warning", () => {
  const { dir, one } = replaced();
  expect(keeping(one).keeping.replaces?.title).toBe("Kept: Two");
  keep(one, "One after all");
  expect(said(dir, "A")).toEqual(ONE);
  expect(() => keep(one, "Twice")).not.toThrow(); // nothing more to do
  expect(versions(dir)[0]?.title).toBe("Kept: One after all");
});

test("after the project went back, keeping again gives all the thread's edit", () => {
  const { dir, one } = project();
  const start = versions(dir)[0]?.id ?? "";
  says(one, "A", "one's");
  keep(one, "A");
  says(one, "B", "one's");
  keep(one, "B");
  goBack(dir, start);
  expect([said(dir, "A"), said(dir, "B")]).toEqual([["start"], ["start"]]);
  keep(one, "Again");
  expect([said(dir, "A"), said(dir, "B")]).toEqual([ONE, ONE]);
  // Gone back again, and then only B changed here: the project's going back of A stands.
  goBack(dir, start);
  says(one, "B", "more");
  keep(one, "B alone");
  expect([said(dir, "A"), said(dir, "B")]).toEqual([["start"], [...ONE, "more"]]);
});

test("going back in the thread is a change to the videos it alters", () => {
  const { dir, one } = project();
  const start = versions(one)[0]?.id ?? "";
  says(one, "A", "one's");
  keep(one, "A");
  goBack(one, start);
  expect(keeping(one).keeping.canKeep).toBe(true);
  keep(one, "Back");
  expect(said(dir, "A")).toEqual(["start"]);
});

test("a thread that kept before there were notes warns once, and is right from then on", () => {
  const { dir, one, two } = replaced();
  rmSync(noteOf(one));
  says(one, "B", "one's");
  expect(keeping(one).keeping.replaces?.title).toBe("Kept: Two");
  expect(listed(one, dir)).toContain('Text "two\'s" at 0:00.0 now reads "one\'s"');
  keep(one, "One again");
  expect(said(dir, "A")).toEqual(ONE);
  says(two, "A", "two's again");
  keep(two, "Two again");
  says(one, "B", "more");
  keep(one, "One, a third time");
  expect(said(dir, "A")).toEqual([...TWO, "two's again"]);
});

test("a note is only believed when it's this thread's", () => {
  const { dir, one, two } = replaced();
  says(one, "B", "one's");
  const good = readFileSync(noteOf(one), "utf8");
  const { videos } = JSON.parse(good);
  const bad = [
    ...["{", "[]", "null", '{"id":"--all","videos":[]}', '{"id":1}'],
    JSON.stringify({ id: versions(one)[0]?.id, videos: "videos/A" }),
    JSON.stringify({ id: "1".repeat(40), videos }),
    readFileSync(noteOf(two), "utf8"),
    JSON.stringify({ id: versions(dir)[0]?.id, videos }),
  ];
  for (const text of bad) {
    writeFileSync(noteOf(one), text);
    expect([text, keeping(one).keeping.replaces?.title]).toEqual([text, "Kept: Two"]);
  }
  writeFileSync(noteOf(one), good);
  expect(keeping(one).keeping.replaces).toBeUndefined();
});

test("a keep stopped before its note leaves the project kept and the thread as without one", () => {
  const { dir, one, two } = project();
  mkdirSync(noteOf(one)); // it can't be written
  says(one, "A", "one's");
  expect(keep(one, "One")).toBe("Kept: One");
  expect(said(dir, "A")).toEqual(ONE);
  expect(keeping(one).keeping).toEqual({ canKeep: false, current: true });
  says(two, "A", "two's");
  keep(two, "Two");
  says(one, "B", "one's");
  expect(keeping(one).keeping.replaces?.title).toBe("Kept: Two");
  // And one the project never got has no note at all.
  rmSync(noteOf(one), { recursive: true });
  mkdirSync(join(dir, ".git", "refs", "heads", "main.lock"), { recursive: true });
  expect(() => keep(one, "One again")).toThrow("nothing was changed");
  expect(existsSync(noteOf(one))).toBe(false);
});

test("a thread made from another goes by that one's last keep", () => {
  const { dir, one, two, thread } = project();
  says(one, "A", "one's");
  keep(one, "One");
  const three = thread("three", one);
  says(two, "A", "two's");
  keep(two, "Two");
  says(three, "B", "three's");
  keep(three, "Three");
  expect([said(dir, "A"), said(dir, "B")]).toEqual([TWO, ["start", "three's"]]);
});

test("a video another thread deleted or renamed stays so, unless this one changed it since", () => {
  for (const changes of [false, true]) {
    const { dir, one, two } = project();
    says(one, "A", "one's");
    keep(one, "One");
    renameSync(at(two, "A"), at(two, "New"));
    says(two, "New", "two's");
    keep(two, "Two");
    expect(said(dir, "A")).toBeUndefined();
    says(one, "B", "one's");
    if (changes) says(one, "A", "more");
    expect(!!keeping(one).keeping.replaces).toBe(changes);
    keep(one, "One again");
    expect(said(dir, "A")).toEqual(changes ? [...ONE, "more"] : undefined);
    expect([said(dir, "New"), said(dir, "B")]).toEqual([TWO, ONE]);
  }
});

test("what B plays of A's comes with B, and A in the project plays what it did", () => {
  const { dir, one, two } = project();
  const insert = (path: string) => ({ op: "add", type: "insert", path, from: 0, to: 1 }) as const;
  // Both threads draw a title for A; a page of A's, with its picture and style, is only one's.
  writeFileSync(at(one, "A", "title.mp4"), "one's title");
  edit(fileOf(one, "A"), [insert("title.mp4")]);
  writeFileSync(at(one, "A", "card.html"), '<link href="card.css"><img src="logo.png">');
  writeFileSync(at(one, "A", "card.css"), "a{}");
  writeFileSync(at(one, "A", "logo.png"), "a logo");
  says(one, "A", "one's");
  keep(one, "One");
  rmSync(at(two, "A"), { recursive: true });
  mkdirSync(at(two, "A"));
  writeFileSync(at(two, "A", "title.mp4"), "two's title");
  edit(fileOf(two, "A"), [insert("title.mp4")]);
  saveVersion(two);
  keep(two, "Two");
  const plays = (video: string) =>
    load(fileOf(dir, video)).project.inserts.map((i) =>
      readFileSync(at(dir, video, i.path), "utf8"),
    );
  const before = plays("A");
  expect(existsSync(at(dir, "A", "card.html"))).toBe(false);
  edit(fileOf(one, "B"), [insert("../A/title.mp4"), insert("../A/card.html")]);
  saveVersion(one);
  expect(listed(one, dir)).toContain("A graphic of video A added");
  // Through a link nothing is written: the project's folder of A is one that has the page and not its style.
  const real = join(temp(), "A");
  renameSync(at(dir, "A"), real);
  symlinkSync(real, at(dir, "A"), "junction");
  chmodSync(join(real, "title.mp4"), 0o644); // kept, so read-only (#989)
  for (const name of ["card.html", "logo.png", "title.mp4"]) {
    copyFileSync(at(one, "A", name), join(real, name));
  }
  expect(() => keep(one, "No")).toThrow('"videos/A" in the project is a link');
  expect(existsSync(join(real, "card.css"))).toBe(false);
  for (const name of ["card.html", "logo.png"]) rmSync(join(real, name));
  writeFileSync(join(real, "title.mp4"), "two's title");
  rmSync(at(dir, "A"));
  renameSync(real, at(dir, "A"));
  keep(one, "One again");
  expect(plays("B")).toEqual(["one's title", '<link href="card.css"><img src="logo.png">']);
  for (const name of ["card.css", "logo.png"]) expect(existsSync(at(dir, "A", name))).toBe(true);
  expect(plays("A")).toEqual(before);

  // Where the project has a newer page by that name, it isn't written over: the user is told.
  const three = newThread(dir, "three", join(temp(), "threads"));
  writeFileSync(at(three, "A", "card.html"), "three's card");
  saveVersion(three);
  keep(three, "Three");
  says(one, "B", "more");
  const { canKeep, refused } = keeping(one).keeping;
  expect(canKeep).toBe(false);
  expect(refused).toContain('it plays "videos/A/card.html", which belongs to another video');
  expect(() => keep(one, "No")).toThrow(refused);
  expect(readFileSync(at(dir, "A", "card.html"), "utf8")).toBe("three's card");
});

const insert = (path: string) => ({ op: "add", type: "insert", path, from: 0, to: 1 }) as const;
/** What the inserts of `name` in the project are, as the video would play them. */
const drawn = (dir: string, name: string) =>
  load(fileOf(dir, name)).project.inserts.map((i) => readFileSync(at(dir, name, i.path), "utf8"));
/** A render made in `video` under the name `clip`: a new file in the old one's place, as `motion` leaves one. */
function render(dir: string, video: string, text: string, clip = "title.mp4") {
  writeFileSync(at(dir, video, "part"), text);
  renameSync(at(dir, video, "part"), at(dir, video, clip));
}
/** Thread one has kept A, which plays a render of its own. */
function rendered() {
  const p = project();
  render(p.one, "A", "first");
  edit(fileOf(p.one, "A"), [insert("title.mp4")]);
  saveVersion(p.one);
  keep(p.one, "One");
  expect(drawn(p.dir, "A")).toEqual(["first"]);
  return p;
}

test("a clip rendered again under its name comes with the next keep, whatever else changed", () => {
  const { dir, one } = rendered();
  expect(keeping(one).keeping).toEqual({ canKeep: false, current: true });
  render(one, "A", "second");
  says(one, "B", "one's");
  expect(keeping(one).keeping).toEqual({
    ...{ canKeep: true, current: false, again: ["videos/A/title.mp4"] },
  });
  keep(one, "Both");
  expect([drawn(dir, "A"), said(dir, "B")]).toEqual([["second"], ONE]);
  // The version before still plays the first.
  expect(readFileSync(at(dir, "A", "title.mp4"), "utf8")).toBe("first");
  // By itself it's enough, more than once, and the same bytes again are no change.
  render(one, "A", "third");
  render(one, "A", "third", (load(fileOf(one, "A")).project.inserts[0] as { path: string }).path);
  expect(keeping(one).keeping.canKeep).toBe(true);
  keep(one, "Third");
  expect(drawn(dir, "A")).toEqual(["third"]);
  render(one, "A", "third", (load(fileOf(one, "A")).project.inserts[0] as { path: string }).path);
  expect(keeping(one).keeping).toEqual({ canKeep: false, current: true });
});

test("a render is a change to each video that plays it, and never to one another thread keeps", () => {
  const { dir, one, two } = rendered();
  says(two, "A", "two's");
  keep(two, "Two");
  // Two's A stays while one's render is as it kept it.
  says(one, "B", "one's");
  expect(keeping(one).keeping.replaces).toBeUndefined();
  keep(one, "B");
  expect(said(dir, "A")).toEqual(TWO);
  // Made again, it's a change of one's, over two's: said first.
  edit(fileOf(one, "B"), [insert("../A/title.mp4")]);
  saveVersion(one);
  keep(one, "B with it");
  render(one, "A", "second");
  const now = keeping(one).keeping;
  expect([now.canKeep, !!now.replaces]).toEqual([true, true]);
  keep(one, "Again");
  expect([drawn(dir, "A"), drawn(dir, "B")]).toEqual([["second"], ["second"]]);
});

test("a thread that changed nothing but a clip it was given can keep it", () => {
  const { dir, thread } = rendered();
  const three = thread("three");
  expect(keeping(three).keeping).toEqual({ canKeep: false, current: false });
  render(three, "A", "three's");
  expect(keeping(three).keeping.canKeep).toBe(true);
  keep(three, "Three");
  expect(drawn(dir, "A")).toEqual(["three's"]);
});

test("a clip two threads each make, that the edit named and nobody had, is said to replace the other's (#1168)", () => {
  const { dir, thread } = project();
  edit(fileOf(dir, "A"), [insert("title.mp4")]);
  saveVersion(dir);
  const [one, two] = [thread("three"), thread("four")];
  render(one, "A", "one's");
  render(two, "A", "two's");
  expect(keeping(two).keeping).toEqual({ canKeep: true, current: false });
  keep(one, "One");
  const again = ["videos/A/title.mp4"];
  expect(keeping(two).keeping).toEqual({ canKeep: true, current: false, again, over: again });
  // One's own, and one the project had when the thread started, are only made again.
  render(one, "A", "one's second");
  expect(keeping(one).keeping).toEqual({ canKeep: true, current: false, again });
  const later = thread("five");
  render(later, "A", "five's");
  expect(keeping(later).keeping).toEqual({ canKeep: true, current: false, again });
  // Both stay on disk, and the video plays the last one kept.
  keep(two, "Two");
  expect(drawn(dir, "A")).toEqual(["two's"]);
  expect(readFileSync(at(dir, "A", "title.mp4"), "utf8")).toBe("one's");
});

test("a page no video plays never stops a keep", () => {
  const { dir, one, two } = project();
  writeFileSync(at(one, "A", "card.css"), "one's");
  writeFileSync(join(one, "overview.html"), '<link href="videos/A/card.css">');
  saveVersion(one);
  keep(one, "One");
  writeFileSync(at(two, "A", "card.css"), "two's");
  saveVersion(two);
  keep(two, "Two");
  writeFileSync(join(one, "overview.html"), '<link href="videos/A/card.css">More');
  saveVersion(one);
  expect(keeping(one).keeping.refused).toBeUndefined();
  keep(one, "One again");
  expect(readFileSync(join(dir, "overview.html"), "utf8")).toEndWith("More");
  expect(readFileSync(at(dir, "A", "card.css"), "utf8")).toBe("two's");
});

test("a picture on a page that's an insert too, gone as the thread starts, never goes over the project's newer one (#1168)", () => {
  const { dir, thread } = project();
  const logo = at(dir, "A", "logo.png");
  writeFileSync(logo, "\x89PNG first", "latin1");
  writeFileSync(at(dir, "A", "card.html"), '<img src="logo.png">');
  edit(fileOf(dir, "A"), [insert("card.html"), insert("logo.png")]);
  saveVersion(dir);
  rmSync(logo);
  const later = thread("three");
  writeFileSync(logo, "\x89PNG newer", "latin1");
  saveVersion(dir);
  says(later, "A", "three's");
  keep(later, "Three");
  expect(readFileSync(logo, "latin1")).toBe("\x89PNG newer");
});

test("a video that's gone from the project is told apart from one it has another edit of", () => {
  const { dir, one } = project();
  const start = versions(dir)[0]?.id ?? "";
  says(one, "New", "one's");
  says(one, "A", "one's");
  keep(one, "One");
  goBack(dir, start);
  says(one, "B", "one's");
  expect(keeping(one).keeping).toEqual({
    ...{ canKeep: true, current: false, left: ["videos/A"], gone: ["videos/New"] },
  });
});

test("two threads' own renders under one name, in the same words, are told apart", () => {
  const { dir, one, two } = project();
  const start = versions(dir)[0]?.id ?? "";
  for (const [t, text] of [
    [one, "one's"],
    [two, "two's"],
  ] as const) {
    render(t, "A", text);
    edit(fileOf(t, "A"), [insert("title.mp4")]);
    saveVersion(t);
  }
  expect(keeping(two).keeping.replaces).toBeUndefined();
  keep(two, "Two");
  expect(keeping(one).keeping.replaces?.title).toBe("Kept: Two");
  keep(one, "One");
  expect(drawn(dir, "A")).toEqual(["one's"]);
  // Its own earlier render there is nobody else's: no warning, kept again and gone back to.
  render(
    one,
    "A",
    "one's second",
    (load(fileOf(one, "A")).project.inserts[0] as { path: string }).path,
  );
  expect(keeping(one).keeping.replaces).toBeUndefined();
  const first = versions(dir)[0]?.id ?? "";
  keep(one, "Second");
  goBack(dir, first);
  expect(keeping(one).keeping).toMatchObject({ canKeep: true });
  expect(keeping(one).keeping.replaces).toBeUndefined();
  goBack(dir, start);
  expect(keeping(one).keeping.replaces).toBeUndefined();
});
