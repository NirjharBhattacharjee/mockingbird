import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { git } from "../src/git.ts";
import {
  changes,
  changesMany,
  goBack,
  initProject,
  keep,
  keepChanges,
  keeping,
  newThread,
  saveNow,
  saveVersion,
  versions,
} from "../src/index.ts";
import { pictures } from "../src/plays.ts";

/** A version holds the pictures its pages show, so keeping and going back bring them as they do the edit (#867). */

setDefaultTimeout(30_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-pictures-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const film = (dir: string, ...path: string[]) => join(dir, "videos", "Film", ...path);
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "latin1");
};
const text = (path: string) => readFileSync(path, "latin1");
const add = (dir: string, op: object) =>
  edit(film(dir, "project.json"), [{ op: "add", from: 0, to: 1, ...op } as never]);
const more = (dir: string, said = "more") => add(dir, { type: "text", text: said });
const show = (dir: string, path = "title.html") => add(dir, { type: "insert", path });
const held = (dir: string, id = "HEAD") =>
  git(dir, ["ls-tree", "-r", "-z", "--name-only", id])
    .out.split("\0")
    .filter((n) => n && !n.endsWith("project.json"))
    .map((n) => n.replace("videos/Film/", ""));
const latest = (dir: string) => versions(dir)[0]?.id ?? "";
/** A file of `size` bytes that takes no disk. */
const big = (path: string, size: number, start = "") => {
  write(path, start);
  truncateSync(path, size);
};
const FIVE = 5 << 20;

/** A project whose video shows `page`, with `files` beside it, all in a version. */
function project(
  page = '<img src="logo.png">',
  files: Record<string, string> = { "logo.png": "1" },
) {
  const dir = join(temp(), "Shots");
  mkdirSync(film(dir), { recursive: true });
  write(film(dir, "title.html"), page);
  for (const [name, body] of Object.entries(files)) write(film(dir, name), body);
  show(dir);
  initProject(dir);
  const home = join(temp(), "threads");
  return { dir, start: (name: string, from?: string) => newThread(dir, name, home, from) };
}

/** The same, saved before versions held pictures. */
function older(page?: string, files?: Record<string, string>) {
  const p = project(page, files);
  git(p.dir, ["add", "-A"]);
  git(p.dir, ["commit", "-q", "-m", "before"]);
  expect(held(p.dir)).toEqual(["title.html"]);
  return p;
}

test("only a picture's bytes changed: that's an edit to keep, and going back brings the old one", () => {
  const { dir, start } = project();
  saveVersion(dir);
  const t = start("one");
  const before = latest(t);
  write(film(t, "logo.png"), "2");
  expect(keeping(t).keeping.canKeep).toBe(true);
  expect(keep(t, "One")).toBe("Kept: One");
  expect(text(film(dir, "logo.png"))).toBe("2");
  expect(changes(dir, before, latest(dir)).map((c) => c.text)).toEqual([
    "A picture of video Film changed",
  ]);
  goBack(t, before);
  expect(text(film(t, "logo.png"))).toBe("1");
  goBack(dir, before);
  expect(text(film(dir, "logo.png"))).toBe("1");
});

test("a picture the user replaced in the project stays when the thread left its own alone", () => {
  const { dir, start } = project();
  saveVersion(dir);
  const [a, b] = [start("a"), start("b")];
  write(film(dir, "logo.png"), "the user's");
  saveVersion(dir);
  more(a);
  saveVersion(a);
  // Review says the same: the picture isn't among what keeping changes.
  const said = keepChanges(a, latest(dir), latest(a)).map((c) => c.text);
  expect(said.length).toBe(1);
  expect(said[0]).not.toContain("picture");
  expect(keep(a, "A")).toBe('Kept: A, with the project\'s newer "logo.png"');
  expect(text(film(dir, "logo.png"))).toBe("the user's");
  expect(keeping(a).keeping).toEqual({ canKeep: false, current: true });
  // One both changed is the thread's, and the user's is in the version before.
  const before = latest(dir);
  write(film(b, "logo.png"), "b's");
  expect(keep(b, "B")).toBe("Kept: B");
  expect(text(film(dir, "logo.png"))).toBe("b's");
  goBack(dir, before);
  expect(text(film(dir, "logo.png"))).toBe("the user's");
});

test("a project from before this opens, goes back and keeps as it did, and its next save takes the pictures in", () => {
  const { dir, start } = older();
  const old = latest(dir);
  const t = start("one");
  expect(text(film(t, "logo.png"))).toBe("1");
  expect([latest(dir), held(dir), held(t)]).toEqual([old, ["title.html"], ["title.html"]]);
  // A copy the thread hasn't changed is no edit of its own.
  expect(saveVersion(t)).toBeUndefined();
  expect(keeping(t).keeping.canKeep).toBe(false);
  // Its next save has the picture, and going back to one that never knew of it leaves it there.
  more(dir);
  expect(saveVersion(dir)).toBeDefined();
  expect(held(dir)).toEqual(["logo.png", "title.html"]);
  goBack(dir, old);
  expect(text(film(dir, "logo.png"))).toBe("1");
  // The user's newer picture stays under a thread that only had the old one.
  write(film(dir, "logo.png"), "2");
  more(t);
  expect(keep(t, "One")).toBe('Kept: One, with the project\'s newer "logo.png"');
  expect(text(film(dir, "logo.png"))).toBe("2");
});

test("a picture changed in a thread of a project from before this is kept, with no other edit", () => {
  const { dir, start } = older();
  const t = start("one");
  // Git calls the picture neither saved nor unsaved, so it's one to watch.
  expect(keeping(t).keeping.canKeep).toBe(false);
  expect(keeping(t).watch).toContain(join("videos", "Film", "logo.png"));
  write(film(t, "logo.png"), "2 is longer");
  expect(keeping(t).keeping).toEqual({ canKeep: true, current: false });
  expect(keep(t, "One")).toBe("Kept: One");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
  expect(text(film(dir, "logo.png"))).toBe("2 is longer");
  // The project's, in no version till then, was saved in one first.
  goBack(dir, versions(dir)[1]?.id ?? "");
  expect(text(film(dir, "logo.png"))).toBe("1");
});

test("going back saves a picture that no version holds before it replaces it, in a thread too", () => {
  const { dir, start } = project();
  saveVersion(dir);
  const old = latest(dir);
  const t = start("one");
  for (const top of [dir, t]) {
    write(film(top, "title.html"), "no picture");
    rmSync(film(top, "logo.png"));
    saveNow(top);
    write(film(top, "logo.png"), "by hand"); // nothing names it, so no save takes it
    saveNow(top);
    expect(held(top)).toEqual(["title.html"]);
    goBack(top, old);
    expect(text(film(top, "logo.png"))).toBe("1");
    goBack(top, versions(top)[1]?.id ?? "");
    expect(text(film(top, "logo.png"))).toBe("by hand");
  }
});

test("what goes past the limits is the same every time: the smallest first, 50 MB a video", () => {
  const names = Array.from({ length: 12 }, (_, i) => `${String.fromCharCode(108 - i)}.png`);
  const { dir } = project(names.map((n) => `<img src="${n}">`).join(""), {});
  for (const n of names) big(film(dir, n), n === "a.png" || n === "l.png" ? FIVE - 1 : FIVE);
  big(film(dir, "over.png"), FIVE + 1);
  write(film(dir, "title.html"), `${text(film(dir, "title.html"))}<img src="over.png">`);
  const ten = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "l"].map((n) => `${n}.png`);
  expect(
    pictures(dir)
      .map((n) => n.replace("videos/Film/", ""))
      .sort(),
  ).toEqual(ten);
  saveVersion(dir);
  expect(held(dir)).toEqual([...ten, "title.html"]);
  more(dir);
  saveVersion(dir);
  expect(held(dir)).toEqual([...ten, "title.html"]);
  // Counted, not one line each, in the version's title too.
  const said = () => changes(dir, versions(dir)[1]?.id ?? "", latest(dir)).map((c) => c.text);
  for (const n of ten) big(film(dir, n), n === "a.png" || n === "l.png" ? FIVE - 1 : FIVE, "new");
  expect(saveVersion(dir)).toBe("10 pictures of video Film changed");
  expect(said()).toEqual(["10 pictures of video Film changed"]);
  // One is said as one, and each kind of change once. Two more fit in the room two leave.
  write(film(dir, "a.png"), "newer");
  rmSync(film(dir, "b.png"));
  rmSync(film(dir, "c.png"));
  write(
    film(dir, "title.html"),
    text(film(dir, "title.html")).replace(/<img src="[bc].png">/g, ""),
  );
  saveVersion(dir);
  expect(said().sort()).toEqual([
    "2 pictures of video Film added",
    "2 pictures of video Film removed",
    "A graphic of video Film changed",
    "A picture of video Film changed",
  ]);
});

test("a file too big for a version is said to the user when it changed", () => {
  const { dir, start } = project('<video src="loop.mp4">', {});
  big(film(dir, "loop.mp4"), FIVE + 1, "one");
  saveVersion(dir);
  const old = latest(dir);
  const t = start("one");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: false });
  // The thread changed nothing else, and it isn't lost without a word.
  big(film(t, "loop.mp4"), FIVE + 2, "two");
  const why = 'the project has another file called "videos/Film/loop.mp4", which a graphic shows';
  expect(keeping(t).keeping.refused).toContain(why);
  expect(() => keep(t, "One")).toThrow(why);
  const next = start("two");
  // Going back can't bring the old one, and says so.
  more(dir);
  saveVersion(dir);
  const later = Date.now() / 1000 + 60;
  utimesSync(film(dir, "loop.mp4"), later, later);
  const went = goBack(dir, old);
  expect(went).toStartWith("Went back to: ");
  expect(went).toEndWith(', with "loop.mp4" as it is now');
  // One the user has a newer one of in the project stays there, and the title says that.
  big(film(dir, "loop.mp4"), FIVE + 3, "the user's");
  more(next, "of its own");
  expect(keep(next, "Two")).toBe('Kept: Two, with the project\'s newer "loop.mp4"');
  // By another name it's kept.
  write(film(t, "title.html"), '<video src="mine.mp4">');
  big(film(t, "mine.mp4"), FIVE + 2, "two");
  expect(keep(t, "One")).toBe("Kept: One");
  expect(text(film(dir, "mine.mp4")).slice(0, 3)).toBe("two");
});

test("going back says when a file no version can hold stays in the place of the version's", () => {
  const { dir, start } = project();
  saveVersion(dir);
  const t = start("one");
  for (const top of [dir, t]) {
    const old = latest(top);
    big(film(top, "logo.png"), FIVE + 1, "the user's");
    // Nothing else changed, so there's no new version to say it in.
    expect(() => goBack(top, old)).toThrow(
      'Already at that version, with "logo.png" as it is now.',
    );
    // It's there, so it isn't "removed".
    const said = "A picture of video Film grew too big for a version";
    expect(versions(top)[0]?.title).toBe(said);
    expect(changes(top, old, latest(top)).map((c) => c.text)).toEqual([said]);
    expect(changesMany(top, [[old, latest(top)]])[0]?.map((c) => c.text)).toEqual([said]);
    more(top);
    saveVersion(top);
    expect(goBack(top, old)).toMatch(/^Went back to: .*, with "logo.png" as it is now$/);
    expect(text(film(top, "logo.png")).slice(0, 10)).toBe("the user's");
  }
});

test("going back to a version that never knew of a picture says it changed, whatever its date", () => {
  const { dir } = older();
  const old = latest(dir);
  more(dir);
  saveVersion(dir);
  // Unchanged, it's as it was.
  expect(goBack(dir, old)).not.toContain("as it is now");
  Bun.sleepSync(2100); // a version's time is in whole seconds
  write(film(dir, "logo.png"), "from a camera");
  utimesSync(film(dir, "logo.png"), 1e9, 1e9);
  more(dir);
  saveVersion(dir);
  expect(goBack(dir, old)).toEndWith(', with "logo.png" as it is now');
});

test("going back names no picture that only got new times: new permissions, or a thread's copy", () => {
  const { dir, start } = older();
  const old = latest(dir);
  Bun.sleepSync(2100); // a version's time is in whole seconds
  const t = start("one"); // from before versions held pictures, so it's given a copy now
  more(dir);
  saveVersion(dir);
  Bun.sleepSync(2100);
  chmodSync(film(dir, "logo.png"), 0o600);
  utimesSync(film(dir, "logo.png"), Date.now() / 1000, Date.now() / 1000);
  for (const top of [dir, t]) {
    more(top, "again");
    saveVersion(top);
    expect(goBack(top, old)).toStartWith("Went back to: ");
    expect(versions(top)[0]?.title).not.toContain("as it is now");
  }
});

test("going back right after a change of only a picture's permissions doesn't name it", () => {
  const { dir } = older();
  const old = latest(dir);
  Bun.sleepSync(2100); // a version's time is in whole seconds
  more(dir);
  saveVersion(dir); // the first to hold the picture
  chmodSync(film(dir, "logo.png"), 0o600);
  expect(goBack(dir, old)).toStartWith("Went back to: ");
  expect(versions(dir)[0]?.title).not.toContain("as it is now");
});

test("going back runs git as often with thirty new pictures as with three", () => {
  const runs = (count: number) => {
    const names = [...Array(count).keys()].map((n) => `${n}.png`);
    const files = Object.fromEntries(names.map((name) => [name, name]));
    const { dir } = older(names.map((name) => `<img src="${name}">`).join(""), files);
    const old = latest(dir);
    more(dir);
    saveVersion(dir); // the first to hold them
    // Newer than the version gone back to, so each is asked of.
    for (const name of names) utimesSync(film(dir, name), 4e9, 4e9);
    const spawned = spyOn(Bun, "spawnSync");
    goBack(dir, old);
    const n = spawned.mock.calls.length;
    spawned.mockRestore();
    expect(n).toBeGreaterThan(0);
    return n;
  };
  expect(runs(30)).toBe(runs(3));
});

test("a page's bytes are never changed, and accents and other letters find their picture", () => {
  const latin = "<meta charset=latin1><img src='logo.png'><p>Caf\xe9. Here's logo.png</p>";
  const { dir, start } = project(latin);
  saveVersion(dir);
  const t = start("one");
  write(film(t, "logo.png"), "2");
  const apart = "cafe\u0301.png";
  writeFileSync(film(dir, apart), "the project's");
  writeFileSync(film(t, apart), "the thread's");
  writeFileSync(film(t, "accent.html"), `<img src="${apart}">`);
  show(t, "accent.html");
  expect(keep(t, "One")).toBe("Kept: One");
  expect(text(film(dir, "title.html"))).toBe(latin);
  expect(text(film(dir, "logo.png"))).toBe("2");
  expect(text(film(dir, apart))).toBe("the thread's");
});

test("a page that reads project.json keeps its LUT, and a script's helper can change in a second thread", () => {
  const { dir, start } = project('<script type="module" src="main.mjs"></script>', {
    "main.mjs": 'import "./util.mjs"; fetch("project.json")',
    "util.mjs": "1",
    "a.cube": "LUT",
  });
  add(dir, { type: "insert", path: "b.mp4", effects: [{ name: "lut", file: "a.cube" }] });
  saveVersion(dir);
  const t = start("one");
  write(film(t, "util.mjs"), "2");
  expect(keep(t, "One")).toBe("Kept: One");
  expect([text(film(dir, "util.mjs")), text(film(dir, "a.cube"))]).toEqual(["2", "LUT"]);
});

test("a script's import and the page's own file by the same name are both held, kept and given", () => {
  const { dir, start } = project('<script type="module" src="js/main.mjs"></script>', {
    "config.mjs": "the page's",
    "js/main.mjs": 'import "./config.mjs"',
    "js/config.mjs": "1",
  });
  saveVersion(dir);
  expect(held(dir)).toEqual(["config.mjs", "js/config.mjs", "js/main.mjs", "title.html"]);
  const t = start("one");
  expect(text(film(t, "js", "config.mjs"))).toBe("1");
  write(film(t, "js", "config.mjs"), "2");
  expect(keep(t, "One")).toBe("Kept: One");
  const both = ["config.mjs", join("js", "config.mjs")].map((name) => text(film(dir, name)));
  expect(both).toEqual(["the page's", "2"]);
});

test("a new thread has real files for a page to read, also at the project's top and for a picture that's an insert", () => {
  const dir = join(temp(), "Top");
  write(join(dir, "title.html"), '<img src="logo.png"><img src="pics/a.png">');
  write(join(dir, "logo.png"), "1");
  write(join(dir, "pics", "a.png"), "a");
  write(join(dir, "take.mp4"), "0000ftyp");
  const place = (path: string) =>
    edit(join(dir, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);
  for (const path of ["title.html", "logo.png", "take.mp4"]) place(path);
  initProject(dir);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "before"]);
  const links = (t: string) =>
    readdirSync(t, { recursive: true, withFileTypes: true })
      .filter((e) => e.isSymbolicLink())
      .map((e) => e.name);
  const [a, home] = [newThread(dir, "a", join(temp(), "threads")), join(temp(), "threads")];
  saveVersion(dir);
  for (const t of [a, newThread(dir, "b", home)]) {
    expect(text(join(t, "logo.png")) + text(join(t, "pics", "a.png"))).toBe("1a");
    if (process.platform !== "win32") expect(links(t)).toEqual(["take.mp4"]);
  }
});

test("hidden files stay out of a new thread, as they do of a version", () => {
  const { start } = older('<img src=".own/logo.png"><script>fetch("notes.txt")</script>', {
    ".own/logo.png": "hidden",
    "notes.txt": "not",
  });
  const t = start("one");
  expect([existsSync(film(t, ".own")), existsSync(film(t, "notes.txt"))]).toEqual([false, true]);
});

test("going back only touches the thread's own folders", () => {
  const { dir, start } = older('<img src="pics/a.png">', { "pics/a.png": "1" });
  const t = start("one");
  const old = latest(t);
  const away = temp();
  rmSync(film(t, "pics"), { recursive: true });
  symlinkSync(away, film(t, "pics"), "junction");
  more(t);
  saveVersion(t);
  goBack(t, old);
  expect(readdirSync(away)).toEqual([]);
  expect(text(film(dir, "pics", "a.png"))).toBe("1");
});

test("a thread started from another has that one's pictures", () => {
  const { dir, start } = project('<img src="logo.png"><video src="loop.mp4">');
  big(film(dir, "loop.mp4"), FIVE + 1, "one");
  saveVersion(dir);
  const a = start("a");
  write(film(a, "logo.png"), "a's");
  big(film(a, "loop.mp4"), FIVE + 1, "a's");
  saveVersion(a);
  const b = start("b", a);
  expect([text(film(b, "logo.png")), text(film(b, "loop.mp4")).slice(0, 3)]).toEqual([
    "a's",
    "a's",
  ]);
});
