import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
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
