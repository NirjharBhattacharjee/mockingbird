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
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, newThread, readyToKeep, saveVersion } from "../src/index.ts";

/** Keeping a long render: the server isn't held up reading or copying it (#1077). */

setDefaultTimeout(20_000);

const dirs: string[] = [];
const spies: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const s of spies.splice(0)) s.mockRestore();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SIZE = 3 << 20;
const long = (letter: string) => Buffer.alloc(SIZE, letter);
const play = (dir: string, path: string) =>
  edit(join(dir, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);

/** A project, and a thread of it whose edit plays a long clip of its own. */
function project() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-ready-")));
  dirs.push(root);
  const dir = join(root, "Shots");
  mkdirSync(dir);
  edit(join(dir, "project.json"), [{ op: "add", type: "text", text: "s", from: 0, to: 1 }]);
  initProject(dir);
  saveVersion(dir);
  const t = newThread(dir, "one", join(root, "threads"));
  const clip = join(t, "title.mp4");
  writeFileSync(clip, long("a"));
  play(t, "title.mp4");
  return { root, dir, t, clip, copies: join(dir, ".git", "mockingbird-keeping") };
}

/** A disk that can't share the space of a file. */
function noShare() {
  const { copyFileSync } = fs;
  const spy = spyOn(fs, "copyFileSync").mockImplementation((from, to, mode) => {
    if (mode) throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" });
    copyFileSync(from, to);
  });
  spies.push(spy);
}

/** How many bytes `run` reads while nothing else can run. */
function held(run: () => void): number {
  const { readSync } = fs;
  let bytes = 0;
  const spy = spyOn(fs, "readSync").mockImplementation(((...a: Parameters<typeof readSync>) => {
    const n = readSync(...a);
    bytes += n;
    return n;
  }) as never);
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return bytes;
}

const has = (path: string, letter: string) => readFileSync(path).equals(long(letter));

describe.each([
  ["the disk's own way", () => {}],
  ["on a disk that can't share space", noShare],
])("a long clip, %s", (_name, disk) => {
  test("is kept without being read in the keep, and so it is again", async () => {
    disk();
    const { dir, t, clip, copies } = project();
    utimesSync(clip, 1000, 1000);
    const done = await readyToKeep(t);
    expect(held(() => keep(t, "One"))).toBeLessThan(SIZE);
    done();
    const its = join(dir, "title.mp4");
    expect(has(its, "a")).toBe(true);
    expect(lstatSync(its).mode & 0o222).toBe(0);
    expect(lstatSync(its).mtimeMs).toBeGreaterThan(1_000_000);
    expect(existsSync(copies) ? readdirSync(copies) : []).toEqual([]);

    edit(join(t, "project.json"), [{ op: "add", type: "text", text: "more", from: 0, to: 1 }]);
    const again = await readyToKeep(t);
    expect(held(() => keep(t, "Two"))).toBeLessThan(SIZE);
    again();
  });

  test("made again at the same size, it gets its own name without being read in the keep", async () => {
    disk();
    const { dir, t, clip } = project();
    keep(t, "One");
    writeFileSync(clip, long("b"));
    const done = await readyToKeep(t);
    expect(held(() => keep(t, "Two"))).toBeLessThan(SIZE);
    done();
    const { path } = JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).inserts[0];
    expect(path).toMatch(/^title-[0-9a-f]{8}\.mp4$/);
    expect(has(join(dir, path), "b")).toBe(true);
    expect(has(join(dir, "title.mp4"), "a")).toBe(true);
  });

  test("written to after it was made ready, it's kept as it is now", async () => {
    disk();
    const { dir, t, clip } = project();
    const done = await readyToKeep(t);
    writeFileSync(clip, long("b"));
    keep(t, "One");
    done();
    expect(has(join(dir, "title.mp4"), "b")).toBe(true);
  });
});

test.skipIf(process.platform === "win32")(
  "a clip swapped for a link as its space is shared is copied from the file that was checked",
  () => {
    const { root, dir, t, clip } = project();
    const secret = join(root, "secret");
    writeFileSync(secret, long("s"));
    const { copyFileSync } = fs;
    let swapped = false;
    const spy = spyOn(fs, "copyFileSync").mockImplementation((from, to, mode) => {
      if (from === clip) {
        swapped = true;
        rmSync(clip);
        symlinkSync(secret, clip);
      }
      copyFileSync(from, to, mode);
    });
    spies.push(spy);
    keep(t, "One");
    expect(swapped).toBe(true);
    expect(has(join(dir, "title.mp4"), "a")).toBe(true);
  },
);

test("a copy that fails changes nothing, and what a stopped engine left is cleared", async () => {
  noShare();
  const { dir, t, copies } = project();
  mkdirSync(join(copies, "1-0"), { recursive: true });
  writeFileSync(join(copies, "1-0", "0"), "half a clip");
  const { write } = fs;
  const full = spyOn(fs, "write").mockImplementation(((...a: unknown[]) =>
    (a.at(-1) as (e: Error) => void)(new Error("ENOSPC"))) as unknown as typeof write);
  spies.push(full);
  await expect(readyToKeep(t)).rejects.toThrow("so nothing was changed.");
  expect(readdirSync(copies)).toEqual([]);
  expect(existsSync(join(dir, "title.mp4"))).toBe(false);
  full.mockRestore();
  const done = await readyToKeep(t);
  expect(readdirSync(copies).length).toBe(1);
  expect(keep(t, "One")).toBe("Kept: One");
  done();
  expect(readdirSync(copies)).toEqual([]);
});
