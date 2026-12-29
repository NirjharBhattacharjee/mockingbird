import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BESIDE, clearBeside, DAY, removeTree } from "@mockingbird/video";
import { clearLeftovers, STILLS, WORK } from "../src/leftovers.ts";

/** What a stopped job left is cleared later, and nothing else is (#1359). */

/** A stand-in for the computer's temp folder, never the real one. */
const temp = () => mkdtempSync(join(tmpdir(), "mb-leftovers-"));
const ago = (path: string, days: number) => {
  const at = new Date(Date.now() - days * DAY);
  utimesSync(path, at, at);
};
/** A folder with `files` in it, all last changed `days` ago. */
function left(dir: string, name: string, days: number, files = ["out.mp4"]) {
  const folder = join(dir, name);
  mkdirSync(folder);
  for (const file of files) {
    writeFileSync(join(folder, file), "x");
    ago(join(folder, file), days);
  }
  ago(folder, days);
  return folder;
}

describe("the temp folder", () => {
  test("a working folder goes after two days, stills after thirty", async () => {
    const dir = temp();
    for (const kind of WORK) {
      left(dir, `mockingbird-${kind}-Old123`, 3);
      left(dir, `mockingbird-${kind}-New123`, 1);
    }
    for (const kind of STILLS) {
      left(dir, `mockingbird-${kind}-Old123`, 31);
      left(dir, `mockingbird-${kind}-New123`, 29);
    }
    expect(await clearLeftovers(dir)).toBe(WORK.length + STILLS.length);
    expect(readdirSync(dir).sort()).toEqual(
      [...WORK, ...STILLS].map((kind) => `mockingbird-${kind}-New123`).sort(),
    );
  });

  test("a file still being written keeps its old folder", async () => {
    const dir = temp();
    const folder = left(dir, "mockingbird-render-Abc123", 3, ["done.mp4", "going.mp4"]);
    ago(join(folder, "going.mp4"), 0);
    ago(folder, 3);
    expect(await clearLeftovers(dir)).toBe(0);
    expect(existsSync(folder)).toBe(true);
  });

  test("so does one written deeper, in a folder that doesn't show it", async () => {
    const dir = temp();
    for (const [name, days] of [
      ["mockingbird-draft-New123", 0],
      ["mockingbird-draft-Old123", 3],
    ] as const) {
      const render = left(left(dir, name, 3), "mockingbird-render-Abc123", 3, ["unlevelled.mkv"]);
      ago(join(render, "unlevelled.mkv"), days);
      ago(render, 3);
      ago(join(dir, name), 3);
    }
    expect(await clearLeftovers(dir)).toBe(1);
    expect(readdirSync(dir)).toEqual(["mockingbird-draft-New123"]);
  });

  test("a disk that keeps no times has nothing old on it", async () => {
    const dir = temp();
    const folder = left(dir, "mockingbird-render-Abc123", 3);
    utimesSync(join(folder, "out.mp4"), 0, 0);
    ago(folder, 3);
    const other = left(dir, "mockingbird-render-Xyz789", 3);
    utimesSync(other, 0, 0);
    expect(await clearLeftovers(dir)).toBe(0);
  });

  test("only mockingbird's names, with mkdtemp's six, and only folders", async () => {
    const dir = temp();
    const theirs = [
      "mockingbird-something",
      "mockingbird-render",
      "mockingbird-render-notes",
      "mockingbird-render-Abc1234",
      "mockingbird-render-Abc_12",
      "mockingbird-project-Abc123",
      "my-mockingbird-render-Abc123",
      "mb-test-home-Abc123",
    ];
    for (const name of theirs) left(dir, name, 90);
    const file = join(dir, "mockingbird-speech-Abc123");
    writeFileSync(file, "theirs");
    ago(file, 90);
    expect(await clearLeftovers(dir)).toBe(0);
    expect(readdirSync(dir).length).toBe(theirs.length + 1);
  });

  test("never through a link", async () => {
    const dir = temp();
    const kept = left(temp(), "kept", 90);
    const old = new Date(Date.now() - 90 * DAY);
    const linked = (at: string) => {
      symlinkSync(kept, at, "junction"); // Windows makes one of these with no privilege
      lutimesSync(at, old, old);
    };
    linked(join(dir, "mockingbird-render-Link12"));
    const folder = left(dir, "mockingbird-frame-Abc123", 90);
    linked(join(folder, "assets"));
    linked(join(left(folder, "deeper", 90), "assets"));
    for (const at of [join(folder, "deeper"), folder]) ago(at, 90);
    expect(await clearLeftovers(dir)).toBe(1);
    expect(readdirSync(dir)).toEqual(["mockingbird-render-Link12"]);
    expect(readdirSync(kept)).toEqual(["out.mp4"]);
  });

  test("stops at its number; the rest go next time", async () => {
    const dir = temp();
    for (const n of [1, 2, 3]) left(dir, `mockingbird-ocr-Abc12${n}`, 3);
    expect(await clearLeftovers(dir, 2)).toBe(2);
    expect(await clearLeftovers(dir, 2)).toBe(1);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "one that can't be read doesn't stop the rest",
    async () => {
      const dir = temp();
      const shut = left(dir, "mockingbird-chrome-Aaa111", 3);
      left(dir, "mockingbird-chrome-Zzz999", 3);
      chmodSync(shut, 0o000);
      try {
        expect(await clearLeftovers(dir)).toBe(1);
        expect(readdirSync(dir)).toEqual(["mockingbird-chrome-Aaa111"]);
      } finally {
        chmodSync(shut, 0o700);
      }
    },
  );

  test("a folder that isn't there is nothing to clear", async () => {
    expect(await clearLeftovers(join(temp(), "gone"))).toBe(0);
  });

  // On Windows a file another is deleting says "not permitted" for an instant. `clearStale` leaves
  // such a folder for the next start.
  test.skipIf(process.platform === "win32")(
    "what goes while a folder is being removed is no error",
    async () => {
      const dir = temp();
      for (let i = 0; i < 100; i++) {
        const top = left(dir, `${i}`, 0);
        const deeper = left(left(top, "a", 0), "b", 0, ["1", "2", "3"]);
        await Promise.all([top, deeper, join(top, "a"), top].map(removeTree));
      }
      expect(readdirSync(dir)).toEqual([]);
    },
  );
});

test("beside a video, only old hidden working folders go", async () => {
  const dir = temp();
  for (const kind of ["mix", "music", "sheet", "normalize"]) {
    left(dir, `.mockingbird-${kind}-Old123`, 3);
    left(dir, `.mockingbird-${kind}-New123`, 1);
  }
  left(dir, ".mockingbird-notes-Old123", 90);
  left(dir, "mockingbird-mix-Old123", 90);
  writeFileSync(join(dir, "talk.mp4"), "theirs");
  ago(join(dir, "talk.mp4"), 90);
  expect(await clearBeside(dir)).toBe(4);
  expect(
    readdirSync(dir)
      .filter((n) => n.includes("Old123"))
      .sort(),
  ).toEqual([".mockingbird-notes-Old123", "mockingbird-mix-Old123"]);
  expect(readFileSync(join(dir, "talk.mp4"), "utf8")).toBe("theirs");
});

/** Every `mkdtemp` in the engine is one the clearing knows, so a new one can't leak unseen. */
test("every working folder the engine makes is one that's cleared", async () => {
  const root = resolve(import.meta.dir, "../../..");
  const files = ["apps/daemon/src/**/*.ts", "packages/*/src/**/*.ts"].flatMap((pattern) => [
    ...new Bun.Glob(pattern).scanSync({ cwd: root }),
  ]);
  let calls = 0;
  const unknown: string[] = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    for (const [call, parent, name] of text.matchAll(
      /mkdtemp(?:Sync)?\(\s*join\((.*?),\s*[`"]([^`"]*)[`"]\),?\s*\)/gs,
    )) {
      calls++;
      const kind = /^mockingbird-(.+)-$/.exec(name as string)?.[1] ?? "";
      const known =
        parent === "tmpdir()"
          ? // `{kind}` is still-folder.ts's: one of STILLS.
            [...WORK, ...STILLS].includes(kind) || kind.endsWith("{kind}")
          : parent === "top" || BESIDE.test(`${name}Abc123`);
      if (!known) unknown.push(`${file}: ${call}`);
    }
    // One written some other way would slip past the match above.
    const all = text.match(/\bmkdtemp(Sync)?\(/g)?.length ?? 0;
    const matched = text.match(/mkdtemp(?:Sync)?\(\s*join\(/g)?.length ?? 0;
    if (all !== matched) unknown.push(`${file}: a mkdtemp this test can't read`);
  }
  expect(unknown).toEqual([]);
  expect(calls).toBeGreaterThan(10);
});
