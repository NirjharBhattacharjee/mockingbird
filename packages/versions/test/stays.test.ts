import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import {
  initProject,
  keep,
  keeping,
  newThread,
  others,
  removeThread,
  saveVersion,
  stays,
} from "../src/index.ts";

/** What a page drawn to a video needs comes with a keep (#1095), and what stays in the thread is named (#1070). */

setDefaultTimeout(30_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-stays-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const BIG = (5 << 20) + 1;
const film = (dir: string, ...path: string[]) => join(dir, "videos", "Film", ...path);
const write = (path: string, text: string, size?: number) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (size) truncateSync(path, size);
};
const add = (dir: string, path: string) =>
  edit(film(dir, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);
function project(before: (dir: string) => void = () => {}) {
  const dir = join(temp(), "Shots");
  mkdirSync(film(dir), { recursive: true });
  edit(film(dir, "project.json"), [{ op: "add", type: "text", text: "start", from: 0, to: 1 }]);
  before(dir);
  initProject(dir);
  saveVersion(dir);
  const home = join(temp(), "threads");
  return { dir, start: (name: string) => newThread(dir, name, home) };
}
/** What stays, by name in the video, when keeping and when deleting. */
const named = (t: string, dir: string) =>
  [true, false].map((k) => stays(t, dir, k).map((s) => s.name.replace("videos/Film/", "")));

for (const clip of ["title-motion-1.mp4", "opening.mp4"]) {
  test(`a page drawn to ${clip} brings its files, and a new thread can draw it again`, async () => {
    const { dir, start } = project();
    const t = start("one");
    write(film(t, "title.html"), '<link href="css/a.css"><img src="logo.png">Old');
    write(film(t, "css", "a.css"), '@font-face{src:url("Own.woff2")}');
    write(film(t, "css", "Own.woff2"), "a font");
    write(film(t, "logo.png"), "a logo");
    write(film(t, "unnamed.png"), "nobody's");
    write(film(t, clip), "drawn");
    add(t, clip);
    expect(named(t, dir)).toEqual([[], []]);
    expect(keep(t, "One")).toBe("Kept: One");
    await removeThread(dir, "one");
    const next = start("two");
    for (const [name, text] of [
      ["logo.png", "a logo"],
      ["css/Own.woff2", "a font"],
    ] as const) {
      expect(readFileSync(film(next, name), "utf8")).toBe(text);
    }
    expect(existsSync(film(dir, "unnamed.png"))).toBe(false);
    // A word in it changed, it's drawn and kept again.
    write(film(next, "title.html"), '<link href="css/a.css"><img src="logo.png">New');
    // The kept clip is read-only, so it isn't drawn over through the thread's link (#989).
    expect(() => write(film(next, clip), "drawn again")).toThrow();
    rmSync(film(next, clip));
    write(film(next, clip), "drawn again");
    expect(keep(next, "Two")).toBe("Kept: Two");
    expect(readFileSync(film(dir, "title.html"), "utf8")).toContain("New");
  });
}

test("a page the thread didn't touch and whose video isn't played brings nothing", () => {
  const { start } = project((dir) => {
    write(film(dir, "old.html"), '<img src="old.png"><video src="old.mp4">');
    write(film(dir, "old.png"), "old");
    write(film(dir, "old.mp4"), "old", BIG);
  });
  const t = start("one");
  expect([existsSync(film(t, "old.png")), existsSync(film(t, "old.mp4"))]).toEqual([false, false]);
  add(t, "title-motion-1.mp4");
  keep(t, "One");
  expect(keeping(t).keeping).toEqual({ canKeep: false, current: true });
});

test("what a drawn page needs and a keep can't bring is named, and Keep still works", () => {
  const { dir, start } = project();
  const t = start("one");
  const away = temp();
  write(join(away, "far.png"), "elsewhere");
  symlinkSync(away, film(t, "pics"), "junction");
  write(film(t, ".own", "logo.png"), "hidden");
  write(film(t, "loop.mp4"), "the thread's", BIG);
  write(film(dir, "loop.mp4"), "the project's", BIG);
  write(film(t, "whole.png"), "whole");
  const whole = film(t, "whole.png").replaceAll("\\", "/");
  write(
    film(t, "title.html"),
    `<img src="pics/far.png"><img src=".own/logo.png"><video src="loop.mp4"></video><img src="${whole}">`,
  );
  add(t, "title-motion-1.mp4");
  const all = ["loop.mp4", ".own/logo.png", "pics/far.png", "whole.png"];
  for (const list of named(t, dir)) expect(list.sort()).toEqual(all.sort());
  expect(stays(t, dir, true)[0]).toEqual({
    ...{ name: "videos/Film/loop.mp4", bytes: BIG, page: "videos/Film/title.html" },
  });
  expect(keep(t, "One")).toBe("Kept: One");
  expect(readFileSync(film(dir, "loop.mp4"), "utf8")).toStartWith("the project's");
});

test("a source too big from the start is named with its size, and one that grew and was renamed", () => {
  const { dir, start } = project((dir) => write(film(dir, "scene.blend"), "small"));
  const t = start("one");
  write(film(t, "new.blend"), "new", BIG + 1);
  write(film(t, "scene.blend"), "small", BIG);
  renameSync(film(t, "scene.blend"), film(t, "scene 2.blend"));
  write(film(t, "small.cpp"), "int main(){}");
  write(film(t, "take.mp4"), "a render nobody plays", BIG);
  edit(film(t, "project.json"), [{ op: "add", type: "text", text: "more", from: 0, to: 1 }]);
  const all = [
    { name: "videos/Film/new.blend", bytes: BIG + 1 },
    { name: "videos/Film/scene 2.blend", bytes: BIG },
  ];
  expect([stays(t, dir, true), stays(t, dir, false)]).toEqual([all, all]);
  expect(keep(t, "One")).toBe("Kept: One");
  expect(existsSync(film(dir, "small.cpp"))).toBe(true);
  expect(existsSync(film(dir, "new.blend"))).toBe(false);
  // Copied by hand, it isn't lost any more. With the project's folder gone, all are.
  write(film(dir, "new.blend"), "new", BIG + 1);
  expect(stays(t, dir, false)).toEqual([all[1] as (typeof all)[0]]);
  expect(stays(t, join(dir, "gone"), false)).toEqual(all);
});

test("a big file the edit plays comes with a keep, and is named when the thread is deleted without one", () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(t, "title.html"), '<script>load("scene.bin")</script>');
  write(film(t, "scene.bin"), "3D", BIG);
  add(t, "title.html");
  expect(named(t, dir)).toEqual([[], ["scene.bin"]]);
  keep(t, "One");
  expect(named(t, dir)).toEqual([[], []]);
  // A thread given its copy has nothing of its own in it.
  expect(named(start("two"), dir)).toEqual([[], []]);
});

test("the project's own older picture isn't said to be only in the thread", () => {
  const { dir, start } = project((dir) => {
    write(film(dir, "title.html"), '<img src="logo.png">');
    write(film(dir, "logo.png"), "the first");
    add(dir, "title.html");
  });
  const [one, two] = [start("one"), start("two")];
  write(film(two, "logo.png"), "the second");
  expect(keep(two, "Two")).toBe("Kept: Two");
  write(join(one, "videos", "Other", "page.html"), "one's");
  expect(named(one, dir)).toEqual([[], []]);
  // Changed here too, it's this thread's own: a keep brings it, once it's what is kept.
  write(film(one, "logo.png"), "one's own");
  expect(keep(one, "One")).toBe("Kept: One");
  expect(readFileSync(film(dir, "logo.png"), "utf8")).toBe("one's own");
});

test("a delete names what only a keep would bring, however it's played, and big sources wherever they are", () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(t, "title.html"), '<img src="big.png"><video src="loop.mp4"></video>');
  write(film(t, "big.png"), "picture", BIG + 1);
  write(film(t, "loop.mp4"), "loop", BIG);
  write(film(t, "clip.mp4"), "clip", BIG + 2);
  add(t, "title.html");
  add(t, "clip.mp4");
  expect(named(t, dir)).toEqual([[], ["clip.mp4", "big.png", "loop.mp4"]]);
  keep(t, "One");
  expect(named(t, dir)).toEqual([[], []]);
  write(film(t, "3d", "scene.blend"), "deep", BIG);
  write(film(t, "node_modules", "x.bin"), "a tool's", BIG);
  write(join(t, "videos", "Odd", "project.json"), "{");
  write(join(t, "videos", "Odd", "odd.blend"), "beside", BIG);
  const all = ["3d/scene.blend", "videos/Odd/odd.blend"];
  expect(named(t, dir)).toEqual([all, all]);
});

test("a hidden style a drawn page loads is named", () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(t, ".own", "a.css"), "a{}");
  write(film(t, "title.html"), '<link href=".own/a.css">');
  add(t, "title-motion-1.mp4");
  expect(named(t, dir)).toEqual([[".own/a.css"], [".own/a.css"]]);
});

test("every other file that's only in the thread is found, whatever made it (#1362)", () => {
  const { dir, start } = project((dir) => {
    write(film(dir, "title.html"), '<img src="logo.png">');
    write(film(dir, "logo.png"), "a logo");
    write(join(dir, "terms.pdf"), "linked into every thread");
  });
  const t = start("one");
  const only = [
    ...["brief.txt", "footage/clip.mp4", "footage/notes.json", "videos/Film/bed.wav"],
    ...["videos/Film/captions.srt", "videos/Film/notes/script.md", "videos/Film/thumb.png"],
  ];
  for (const name of only) write(join(t, name), "only here");
  // Not these: hidden, a tool's, empty, a link, of the edit, or the same in the project.
  write(film(t, ".stills", "frames-1", "a.png"), "a look at it");
  write(film(t, "node_modules", "x", "readme.txt"), "a tool's");
  write(film(t, "claimed.mp4"), "");
  symlinkSync(temp(), film(t, "pics"), "junction");
  write(film(t, "more.html"), "a page");
  write(film(t, "kept.mp4"), "the same");
  write(film(dir, "kept.mp4"), "the same");
  let unread = 0;
  const found = () => others(t, dir, () => unread++).map(({ name }) => name);
  expect(found().sort()).toEqual(only.sort());
  // Another file by that name in the project isn't this one.
  write(film(dir, "kept.mp4"), "not same");
  expect(found()).toContain("videos/Film/kept.mp4");
  expect(unread).toBe(0);
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  chmodSync(film(t, "notes"), 0);
  try {
    expect(found()).not.toContain("videos/Film/notes/script.md");
    expect(unread).toBe(1);
  } finally {
    chmodSync(film(t, "notes"), 0o755);
  }
});

test("what a version holds and what the thread was given aren't only there", () => {
  const { dir, start } = project((dir) => {
    write(film(dir, "title.html"), '<script>load("scene.bin")</script>');
    write(film(dir, "scene.bin"), "3D", BIG);
    add(dir, "title.html");
  });
  const t = start("one");
  const found = () => others(t, dir, () => {}).map(({ name }) => name);
  expect(existsSync(film(t, "scene.bin"))).toBe(true);
  // The project has a newer one since: the thread's is the one it was given.
  write(film(dir, "scene.bin"), "newer", BIG + 1);
  expect(found()).toEqual([]);
  // An edit that was never kept is said apart, with the pictures its versions hold.
  write(film(t, "title.html"), '<img src="new.png"><script>load("scene.bin")</script>');
  write(film(t, "new.png"), "new");
  expect(found()).toEqual(["videos/Film/new.png"]);
  saveVersion(t);
  expect(found()).toEqual([]);
  write(film(t, "scene.bin"), "its own", BIG + 2);
  expect(found()).toEqual(["videos/Film/scene.bin"]);
});
