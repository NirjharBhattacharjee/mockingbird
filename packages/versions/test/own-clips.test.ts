import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { oneFile } from "../src/bytes.ts";
import { initProject, keep, keeping, newThread, saveVersion, versions } from "../src/index.ts";

/** Keep takes only files that are in the thread (#865). */

setDefaultTimeout(20_000);

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-own-clips-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const FILM = join("videos", "Film");
/** Puts the clip at `path`, as the project file names it, in the video at `dir`. */
const play = (dir: string, path: string) =>
  edit(join(dir, FILM, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);
/** Every file and link under `dir`, with what a file holds. */
const all = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory() && !/[\\/]\.git([\\/]|$)/.test(e.parentPath))
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return e.isFile() ? [path, readFileSync(path, "utf8")] : [path];
    })
    .sort();

/** A project with footage, a source at its top and a folder of its own, and a thread of it. */
function project() {
  const dir = join(temp(), "Shots");
  write(join(dir, "footage", "shot.mp4"), "footage");
  write(join(dir, "top.mp4"), "top");
  mkdirSync(join(dir, FILM), { recursive: true });
  edit(join(dir, FILM, "project.json"), [
    { op: "add", type: "text", text: "start", from: 0, to: 1 },
  ]);
  initProject(dir);
  saveVersion(dir);
  return { dir, t: newThread(dir, "one", join(temp(), "threads")) };
}

/** Keeping `t` is refused with `why`, which Review is told, and changes nothing in the project. */
function refused(dir: string, t: string, ...why: string[]) {
  const [files, log] = [all(dir), versions(dir).length];
  const k = keeping(t).keeping;
  expect([k.canKeep, k.current]).toEqual([false, false]);
  for (const part of why) expect(k.refused).toContain(part);
  expect(() => keep(t, "One")).toThrow(k.refused);
  expect([all(dir), versions(dir).length]).toEqual([files, log]);
}

// Making a link to a file takes a right a Windows account may not have.
describe.skipIf(process.platform === "win32")("a clip that's a link is refused by its name", () => {
  const links: [string, (away: string, at: string) => string][] = [
    ["to a file outside the thread", (away) => join(away, "notes.txt")],
    ["to a folder", (away) => away],
    ["to nowhere", (away) => join(away, "gone.mp4")],
    ["to itself", (_away, at) => at],
    ["to another file in the thread", (_away, at) => join(dirname(at), "real.mp4")],
  ];
  test.each(links)("%s", (_name, to) => {
    const { dir, t } = project();
    const away = temp();
    write(join(away, "notes.txt"), "some notes");
    write(join(t, FILM, "real.mp4"), "real");
    const at = join(t, FILM, "clip.mp4");
    symlinkSync(to(away, at), at);
    play(t, "clip.mp4");
    refused(
      dir,
      t,
      'the clip "videos/Film/clip.mp4" is a link',
      "Ask the agent to put the real file",
    );
    // The same when the project has a file by that name, which `rename` would read against.
    write(join(dir, FILM, "clip.mp4"), "the project's");
    refused(dir, t, 'the clip "videos/Film/clip.mp4" is a link');
    // What the sentence says to do works.
    rmSync(at);
    write(at, "the real clip");
    expect(keep(t, "One")).toBe("Kept: One");
    const { inserts } = JSON.parse(readFileSync(join(dir, FILM, "project.json"), "utf8"));
    expect(readFileSync(join(dir, FILM, inserts[0].path), "utf8")).toBe("the real clip");
  });
});

test("a clip in a folder that's a link is refused, there or not", () => {
  const { dir, t } = project();
  const away = temp();
  write(join(away, "deep", "clip.mp4"), "elsewhere");
  symlinkSync(away, join(t, FILM, "parts"), "junction");
  play(t, "parts/deep/clip.mp4");
  refused(dir, t, 'the clip "videos/Film/parts/deep/clip.mp4" is a link, or in a linked folder');
  rmSync(join(away, "deep"), { recursive: true });
  refused(dir, t, 'the clip "videos/Film/parts/deep/clip.mp4"');
});

test("the project's own files, through mockingbird's links, are kept as they are", () => {
  const { dir, t } = project();
  // The footage is on another drive, linked into the project.
  const drive = join(temp(), "footage");
  renameSync(join(dir, "footage"), drive);
  symlinkSync(drive, join(dir, "footage"), "junction");
  for (const path of ["../../footage/shot.mp4", "../../top.mp4", "../../footage/gone.mp4"]) {
    play(t, path);
  }
  write(join(t, FILM, "title.mp4"), "a render");
  play(t, "title.mp4");
  const before = all(drive);
  expect(keeping(t).keeping.canKeep).toBe(true);
  expect(keep(t, "One")).toBe("Kept: One");
  expect(all(drive)).toEqual(before);
  expect(readFileSync(join(dir, FILM, "title.mp4"), "utf8")).toBe("a render");
  expect(readFileSync(join(dir, "top.mp4"), "utf8")).toBe("top");
  // A source of the project's that has gone since is still only missing, not the thread's fault.
  rmSync(join(dir, "top.mp4"));
  play(t, "../../top.mp4");
  expect(keep(t, "Again")).toBe("Kept: Again");
});

test("nothing is written through a link in the project that leads nowhere", () => {
  const { dir, t } = project();
  const away = temp();
  write(join(t, FILM, "parts", "title.mp4"), "a render");
  play(t, "parts/title.mp4");
  symlinkSync(join(away, "gone"), join(dir, FILM, "parts"), "junction");
  refused(dir, t, '"videos/Film/parts" in the project is a link that leads nowhere');
  rmSync(join(dir, FILM, "parts"));
  if (process.platform !== "win32") {
    mkdirSync(join(dir, FILM, "parts"));
    symlinkSync(join(away, "gone"), join(dir, FILM, "parts", "title.mp4"));
    refused(dir, t, '"videos/Film/parts/title.mp4" in the project is a link that leads nowhere');
    rmSync(join(dir, FILM, "parts", "title.mp4"));
  }
  expect(readdirSync(away)).toEqual([]);
  expect(keep(t, "One")).toBe("Kept: One");
  expect(readFileSync(join(dir, FILM, "parts", "title.mp4"), "utf8")).toBe("a render");
});

/** What some network drives say: every file is inode 0. */
function noInodes(run: () => void) {
  const { statSync: stat, lstatSync: lstat, fstatSync: fstat } = fs;
  const zero = (real: unknown) =>
    ((...a: unknown[]) => {
      const s = (real as (...a: unknown[]) => fs.Stats | fs.BigIntStats | undefined)(...a);
      return s && Object.assign(s, { ino: typeof s.ino === "bigint" ? 0n : 0 });
    }) as never;
  const spies = [
    spyOn(fs, "statSync").mockImplementation(zero(stat)),
    spyOn(fs, "lstatSync").mockImplementation(zero(lstat)),
    spyOn(fs, "fstatSync").mockImplementation(zero(fstat)),
  ];
  try {
    run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

test("on a drive with no inodes, a keep still brings a clip the thread changed (#1151)", () => {
  const { dir, t } = project();
  for (const [at, text] of [
    [dir, "the project's"],
    [t, "the thread's"],
  ] as const) {
    write(join(at, FILM, "parts", "clip.mp4"), text);
  }
  play(t, "parts/clip.mp4");
  noInodes(() => keep(t, "One"));
  expect(all(dir).map(([, held]) => held)).toContain("the thread's");
});

test("with no inodes, two spellings of a path are one file and two files aren't (#1151)", () => {
  const dir = temp();
  write(join(dir, "Take.mov"), "a");
  write(join(dir, "other.mov"), "a");
  const zero = ((path: string) =>
    Object.assign(lstatSync(path, { bigint: true }), { ino: 0n })) as unknown as typeof lstatSync;
  const take = join(dir, "Take.mov");
  expect(oneFile(take, join(dir, ".", "Take.mov"), zero)).toBe(true);
  expect(oneFile(take, join(dir, "other.mov"), zero)).toBe(false);
  // Two of Windows' ids that round to one number.
  let id = 9007199254740992n;
  const close = ((path: string) =>
    Object.assign(lstatSync(path, { bigint: true }), {
      ino: id++,
    })) as unknown as typeof lstatSync;
  expect(oneFile(take, join(dir, "other.mov"), close)).toBe(false);
});

/** Runs `swap` just as the clip is opened to be read, after every check of its path. */
function asItOpens(clip: string, swap: () => void, run: () => void) {
  const { openSync } = fs;
  let done = false;
  const spy = spyOn(fs, "openSync").mockImplementation(((path: string, ...rest: [string]) => {
    if (path === clip && !done) {
      done = true;
      swap();
    }
    return openSync(path, ...rest);
  }) as never);
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  expect(done).toBe(true);
}

test.each([
  ["new to the project", false],
  ["by a name the project has", true],
])("a clip's folder swapped for a link as it's read isn't kept, %s", (_name, taken) => {
  const { dir, t } = project();
  const away = temp();
  const clip = join(t, FILM, "parts", "clip.mp4");
  write(join(away, "clip.mp4"), "elsewhere");
  write(clip, "the thread's");
  if (taken) write(join(dir, FILM, "parts", "clip.mp4"), "the project's");
  play(t, "parts/clip.mp4");
  const files = all(dir);
  const swap = () => {
    renameSync(dirname(clip), join(t, "was"));
    symlinkSync(away, dirname(clip), "junction");
  };
  asItOpens(clip, swap, () => expect(() => keep(t, "One")).toThrow("so nothing was changed."));
  expect(all(dir)).toEqual(files);
});

test.skipIf(process.platform === "win32")(
  "a clip swapped for a link as it's read isn't kept",
  () => {
    const { dir, t } = project();
    const away = temp();
    const clip = join(t, FILM, "clip.mp4");
    write(join(away, "clip.mp4"), "elsewhere");
    write(clip, "the thread's");
    play(t, "clip.mp4");
    const swap = () => {
      rmSync(clip);
      symlinkSync(join(away, "clip.mp4"), clip);
    };
    asItOpens(clip, swap, () => expect(() => keep(t, "One")).toThrow("so nothing was changed."));
    expect(existsSync(join(dir, FILM, "clip.mp4"))).toBe(false);
    expect(lstatSync(clip).isSymbolicLink()).toBe(true);
  },
);
