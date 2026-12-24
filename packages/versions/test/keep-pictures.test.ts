import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit, load } from "@mockingbird/timeline";
import {
  goBack,
  initProject,
  keep,
  keeping,
  newThread,
  removeThread,
  saveVersion,
  versions,
} from "../src/index.ts";
import { walkedInto } from "./walks-in.ts";

/** Keeping a thread keeps the pictures its graphics show and its LUT files (#867). */

setDefaultTimeout(30_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-pictures-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const png = (what: string) => `\x89PNG\r\n\x1a\n${what}`;
const FILM = join("videos", "Film picture");
const film = (dir: string, ...path: string[]) => join(dir, FILM, ...path);
/** Writes `text`, a byte a letter, to `path`. */
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "latin1");
};
const text = (path: string) => readFileSync(path, "latin1");
const show = (dir: string, path = "title.html") =>
  edit(film(dir, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);
/** Every file under `dir` but git's, by its path from there. */
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory() && !/[\\/]\.git([\\/]|$)/.test(e.parentPath))
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
    .sort();

/** A project with a video in it, and what starts a thread of it. */
function project() {
  const dir = join(temp(), "Shots");
  mkdirSync(film(dir), { recursive: true });
  edit(film(dir, "project.json"), [{ op: "add", type: "text", text: "start", from: 0, to: 1 }]);
  initProject(dir);
  saveVersion(dir);
  const home = join(temp(), "threads");
  return { dir, start: (name: string) => newThread(dir, name, home) };
}

/** Keeping `t` is refused with `why`, which Review is told, and changes nothing in the project. */
function refused(dir: string, t: string, why: string) {
  const [before, log] = [files(dir), versions(dir).length];
  const k = keeping(t).keeping;
  expect([k.canKeep, k.current]).toEqual([false, false]);
  expect(k.refused).toContain(why);
  expect(() => keep(t, "One")).toThrow(k.refused);
  expect([files(dir), versions(dir).length]).toEqual([before, log]);
}

test("a picture a graphic shows is kept, and is in the next thread once the first is deleted", async () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(t, "title.html"), '<img src="logo.png">');
  write(film(t, "logo.png"), png("logo"));
  write(film(t, "unnamed.png"), png("unnamed"));
  for (const made of ["title-motion-1.mp4", "project-draft-1.mp4", "look-board-1.mp4"]) {
    write(film(t, made), "0000ftyp");
  }
  show(t);
  expect(keep(t, "One")).toBe("Kept: One");
  await removeThread(dir, "one");
  expect(files(film(dir))).toEqual(["logo.png", "project.json", "title.html"]);
  const next = start("two");
  expect(text(film(next, "logo.png"))).toBe(png("logo"));
  // A page can't read through a link out of its folder, and the project's is never written over.
  expect(lstatSync(film(next, "logo.png")).isSymbolicLink()).toBe(false);
  write(film(next, "logo.png"), png("changed"));
  expect(text(film(dir, "logo.png"))).toBe(png("logo"));
});

test("a LUT file an effect names is kept, on a clip, an insert and a layer", async () => {
  const { dir, start } = project();
  const t = start("one");
  const lut = (file: string) => [{ name: "lut", file }];
  edit(film(t, "project.json"), [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4, effects: lut("warm.cube") },
    { op: "add", type: "insert", path: "b.mp4", from: 0, to: 1, effects: lut("luts/cold.cube") },
    { op: "add", type: "adjust", from: 0, to: 1, effects: lut("flat.cube") },
  ]);
  const luts = ["warm.cube", join("luts", "cold.cube"), "flat.cube"];
  for (const name of luts) write(film(t, name), `LUT ${name}`);
  write(film(dir, "warm.cube"), "the project's own");
  keep(t, "One");
  await removeThread(dir, "one");
  const { clips, inserts, adjust } = load(film(dir, "project.json")).project;
  const named = [...clips, ...inserts, ...(adjust ?? [])].map((x) => `${x.effects?.[0]?.file}`);
  expect(named[0]).toMatch(/^warm-[0-9a-f]{8}\.cube$/);
  const next = start("two");
  for (const top of [dir, next]) {
    expect(named.map((name) => text(film(top, name)))).toEqual(luts.map((name) => `LUT ${name}`));
  }
  expect(text(film(dir, "warm.cube"))).toBe("the project's own");
});

test("each way a page, its script, its style sheet and its data name a file is found", () => {
  const { dir, start } = project();
  const t = start("one");
  write(
    film(t, "title.html"),
    `<link rel="stylesheet" href="css/style.css"><img src='pics/deep/a.png'><img src=bare.png>
<img src="my%20logo.png"><img src="R&amp;D.png"><img srcset="s1.png 1x, s2.png 2x">
<svg><image href="./drawn.svg#part"/></svg><video src="loop.mp4?v=2"></video>
<div style="background: url(back.png)"></div><p>words.png</p>
<script type="module" src="js/app.js"></script>
<script>picture("two words.png"); picture('it\\'s.png'); picture("copy (1).png"); fetch(\`data.txt\`);
const DATA = "assets/list.json"; mockingbird.audio = [{ path: "hit.mp3" }];</script>`,
  );
  write(film(t, "css", "style.css"), '@font-face{src:url(../fonts/Own.woff2)} a{b:url("in.png")}');
  write(film(t, "js", "app.js"), 'import "./more.mjs"; load("from-page.png")');
  write(film(t, "js", "more.mjs"), 'load("from-module.png")');
  write(film(t, "assets", "list.json"), '{"picture":"listed.jpg"}');
  const mp4 = "\0\0\0\x18ftypisom";
  const named: Record<string, string> = {
    "pics/deep/a.png": png("a"),
    "bare.png": png("bare"),
    "my logo.png": png("space"),
    "R&D.png": png("and"),
    "s1.png": png("1"),
    "s2.png": png("2"),
    "drawn.svg": "<svg/>",
    "loop.mp4": mp4,
    "back.png": png("back"),
    "two words.png": png("words"),
    "it's.png": png("quote"),
    "copy (1).png": png("copy"),
    "data.txt": "some data",
    "hit.mp3": "ID3 a hit",
    "fonts/Own.woff2": "wOF2 a font",
    "css/in.png": png("in"),
    "from-page.png": png("page"),
    "from-module.png": png("module"),
    "listed.jpg": "\xff\xd8\xff a photo",
  };
  for (const [name, bytes] of Object.entries(named)) write(film(t, name), bytes);
  write(film(t, "words.png"), png("only words on the page"));
  write(film(t, "words.png.bak"), "no kind of its own");
  show(t);
  expect(keep(t, "One")).toBe("Kept: One");
  for (const [name, bytes] of Object.entries(named)) {
    expect([name, existsSync(film(dir, name)) && text(film(dir, name))]).toEqual([name, bytes]);
  }
  expect(existsSync(film(dir, "words.png"))).toBe(false);
  // All of it is in the next thread too, and that thread has nothing to keep for it.
  const next = start("two");
  expect(files(film(next))).toEqual(files(film(dir)));
  expect(keeping(next).keeping.canKeep).toBe(false);
});

test("a name in other letter case is found where the disk takes it", () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(t, "title.html"), '<img src="Logo.PNG">');
  write(film(t, "logo.png"), png("the thread's"));
  const takes = existsSync(film(t, "LOGO.png"));
  write(film(dir, "logo.png"), png("the project's"));
  show(t);
  keep(t, "One");
  expect(text(film(dir, "logo.png"))).toBe(png("the project's"));
  const src = /src="(.*)"/.exec(text(film(dir, "title.html")))?.[1] ?? "";
  if (takes) expect(text(film(dir, src))).toBe(png("the thread's"));
  else expect(src).toBe("Logo.PNG"); // no such file: the page never showed it
});

test("two threads' pictures by one name each show in the page kept from them", async () => {
  const { dir, start } = project();
  const page = (top: string) => {
    const [, one = "", two = ""] =
      /src="(.*?)".*url\((.*?)\)/.exec(text(film(top, "title.html"))) ?? [];
    const style = /url\("(.*?)"\)/.exec(text(film(top, "css", "style.css")))?.[1] ?? "";
    const paths = [one, decodeURIComponent(two), join("css", style)];
    return paths.map((path) => text(film(top, path)));
  };
  const make = (name: string) => {
    const t = start(name);
    write(
      film(t, "title.html"),
      `<link href="css/style.css"><img src="logo.png"><i style="b:url(my%20bg.png)">${name}</i><p>logo.png</p>`,
    );
    write(film(t, "css", "style.css"), 'a{b:url("../logo.png")}');
    write(film(t, "logo.png"), png(`${name}'s logo`));
    write(film(t, "my bg.png"), png(`${name}'s back`));
    show(t);
    return t;
  };
  const shows = (name: string) => [
    png(`${name}'s logo`),
    png(`${name}'s back`),
    png(`${name}'s logo`),
  ];
  const [a, b] = [make("a"), make("b")];
  keep(a, "A");
  const keptA = versions(dir)[0]?.id ?? "";
  keep(b, "B");
  expect([page(dir), page(b), page(a)]).toEqual([shows("b"), shows("b"), shows("a")]);
  expect(text(film(dir, "logo.png"))).toBe(png("a's logo"));
  expect(text(film(dir, "title.html"))).toContain("<p>logo.png</p>"); // what the page says stays
  expect(keeping(b).keeping).toEqual({ canKeep: false, current: true });
  // Changed and kept again, the hash is replaced, not added to.
  const own = /src="(.*?)"/.exec(text(film(b, "title.html")))?.[1] ?? "";
  rmSync(film(b, own));
  write(film(b, own), png("b's second"));
  edit(film(b, "project.json"), [{ op: "add", type: "text", text: "more", from: 0, to: 1 }]);
  keep(b, "B again");
  expect(page(dir)[0]).toBe(png("b's second"));
  expect(text(film(dir, "title.html"))).toMatch(/src="logo-[0-9a-f]{8}\.png"/);
  // With both threads gone, a new one has the pictures, and those of a version it goes back to.
  await removeThread(dir, "a");
  await removeThread(dir, "b");
  const c = start("c");
  expect(page(c)[0]).toBe(png("b's second"));
  goBack(c, keptA);
  expect(page(c)).toEqual(shows("a"));
  goBack(dir, keptA);
  expect(page(dir)).toEqual(shows("a"));
});

test("a keep that fails takes the pictures and their folders away, and the page is as it was", () => {
  const { dir, start } = project();
  const t = start("one");
  write(film(dir, "logo.png"), png("the project's"));
  write(film(t, "title.html"), '<img src="logo.png"><img src="pics/a.png"><img src="pics/b.png">');
  write(film(t, "logo.png"), png("the thread's"));
  write(film(t, "pics", "a.png"), png("a"));
  write(film(t, "pics", "b.png"), png("b"));
  show(t);
  // The pictures are copied in, then the project's version can't be saved.
  mkdirSync(join(dir, ".git", "refs", "heads", "main.lock"), { recursive: true });
  const before = files(dir);
  expect(() => keep(t, "One")).toThrow("This edit couldn't be kept, so nothing was changed.");
  expect(files(dir)).toEqual(before);
  expect(existsSync(film(dir, "pics"))).toBe(false);
  rmSync(join(dir, ".git", "refs", "heads", "main.lock"), { recursive: true });
  expect(keep(t, "One")).toBe("Kept: One");
  expect(text(film(dir, "pics", "b.png"))).toBe(png("b"));
});

describe("Keep takes only files that are in the thread", () => {
  /** A thread whose graphic says `page`. */
  const graphic = (page: string) => {
    const { dir, start } = project();
    const t = start("one");
    write(film(t, "title.html"), page);
    show(t);
    return { dir, t, away: temp() };
  };
  const both = (name: string, run: () => void) => {
    test(name, run);
    test.skipIf(process.platform === "win32")(`${name}, with git as on Windows`, () =>
      walkedInto(run),
    );
  };

  both("a picture in a linked folder is refused", () => {
    const { dir, t, away } = graphic('<img src="pics/logo.png">');
    write(join(away, "logo.png"), png("elsewhere"));
    symlinkSync(away, film(t, "pics"), "junction");
    refused(
      dir,
      t,
      `the file "videos/Film picture/pics/logo.png" is a link, or in a linked folder`,
    );
    rmSync(film(t, "pics"));
    write(film(t, "pics", "logo.png"), png("real"));
    keep(t, "One");
    expect(text(film(dir, "pics", "logo.png"))).toBe(png("real"));
  });

  test.skipIf(process.platform === "win32")("a picture that's a link is refused", () => {
    const { dir, t, away } = graphic('<img src="logo.png">');
    write(join(away, "logo.png"), png("elsewhere"));
    symlinkSync(join(away, "logo.png"), film(t, "logo.png"));
    refused(dir, t, `the file "videos/Film picture/logo.png" is a link`);
  });

  both("nothing is written through a link in the project that leads nowhere", () => {
    const { dir, t, away } = graphic('<img src="pics/logo.png">');
    write(film(t, "pics", "logo.png"), png("logo"));
    symlinkSync(join(away, "gone"), film(dir, "pics"), "junction");
    refused(dir, t, `"videos/Film picture/pics" in the project is a link that leads nowhere`);
    expect(readdirSync(away)).toEqual([]);
  });

  test("a hidden file, one of no kind a page shows, and a whole path are refused by name", () => {
    const { dir, t } = graphic("");
    const says = (page: string) => write(film(t, "title.html"), page);
    write(film(t, ".own", "logo.png"), png("hidden"));
    says('<img src=".own/logo.png">');
    refused(dir, t, `"videos/Film picture/.own/logo.png" is hidden`);
    write(film(t, "logo.png"), "only some words");
    says('<img src="logo.png">');
    refused(dir, t, `"videos/Film picture/logo.png", which "videos/Film picture/title.html" names`);
    write(film(t, "sub", "data.sqlite"), "SQLite");
    says('fetch("sub/data.sqlite")');
    refused(dir, t, `"videos/Film picture/sub/data.sqlite", which`);
    write(film(t, "logo.png"), png("logo"));
    says(`<img src="${film(t, "logo.png").replaceAll("\\", "/")}">`);
    refused(dir, t, "by its whole path");
    says('<img src="logo.png">');
    expect(keep(t, "One")).toBe("Kept: One");
  });

  test("a name that leads out of the page's folder takes nothing", () => {
    const { dir, t, away } = graphic("");
    write(join(away, "logo.png"), png("elsewhere"));
    write(join(t, "top.png"), png("above the page"));
    const out = join(away, "logo.png").replaceAll("\\", "/");
    write(film(t, "title.html"), `<img src="${out}"><img src="../../top.png">`);
    expect(keep(t, "One")).toBe("Kept: One");
    expect(files(dir)).toEqual([join(FILM, "project.json"), join(FILM, "title.html")]);
  });

  test("a file that no version holds can't be given another name in, so it's refused", () => {
    const { dir, t } = graphic('<img src="drawn.svg">');
    write(film(t, "drawn.svg"), '<svg><image href="logo.png"/></svg>');
    write(film(t, "logo.png"), png("the thread's"));
    write(film(dir, "logo.png"), png("the project's"));
    refused(dir, t, `the project has another file called "videos/Film picture/logo.png"`);
  });
});
