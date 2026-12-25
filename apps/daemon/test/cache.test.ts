import { afterEach, expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type MaskJob, maskFile } from "../src/effects/subject.ts";
import { probe } from "../src/inspect/probe.ts";
import { GRACE, hit, hold, trim, trimCache } from "../src/install/cache.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { mockingbirdHome } from "../src/runtime.ts";

/** The render cache folders held to their caps, safe for another engine using them (#586). */

const HOUR = 60 * 60 * 1000;
let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** `name` in `folder`, `size` bytes, last changed `ago` ms before `now`. */
function put(folder: string, name: string, size: number, ago: number, now = Date.now()) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  writeFileSync(file, new Uint8Array(size));
  const at = new Date(now - ago);
  utimesSync(file, at, at);
  return file;
}

test("an entry used within the hour stays past the cap; older ones go, oldest first", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const now = Date.now();
  put(dir, "fresh.mkv", 1000, GRACE - 60_000, now);
  put(dir, "old.mkv", 1000, 2 * HOUR, now);
  put(dir, "older.mkv", 1000, 3 * HOUR, now);
  trim(dir, 1500, now, GRACE);
  // fresh alone is over the cap, and another render may be about to read it.
  expect(readdirSync(dir)).toEqual(["fresh.mkv"]);
});

test("a hit marks an entry used, so a trim leaves it", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const seg = put(dir, "a.mkv", 1000, 5 * HOUR);
  put(dir, "b.mkv", 1000, 4 * HOUR);
  expect(hit(seg)).toBe(true);
  expect(Date.now() - statSync(seg).mtimeMs).toBeLessThan(5000);
  expect(hit(join(dir, "none.mkv"))).toBe(false);
  trim(dir, 0, Date.now(), GRACE);
  expect(readdirSync(dir)).toEqual(["a.mkv"]);
});

test("a file a long render still reads isn't taken, however long ago it was found (#900)", async () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const copy = put(dir, "a.copy", 1000, 0);
  put(dir, "b.copy", 1000, 2 * HOUR);
  {
    using _ = hold([copy], 5);
    utimesSync(copy, new Date(0), new Date(Date.now() - 2 * HOUR));
    await Bun.sleep(100);
    trim(dir, 0, Date.now(), GRACE);
    expect(readdirSync(dir)).toEqual(["a.copy"]);
  }
  utimesSync(copy, new Date(0), new Date(Date.now() - 2 * HOUR));
  await Bun.sleep(50);
  trim(dir, 0, Date.now(), GRACE);
  expect(readdirSync(dir)).toEqual([]);
});

test("a subject mask of a cached copy is found again, though using the copy sets its time (#900)", () => {
  dir = join(mockingbirdHome(), "cache", "streams-test");
  const job = (path: string) =>
    maskFile({ path, from: 0, to: 1, size: "4x4", fps: 30, prefix: "", home: dir } as MaskJob);
  const copy = put(dir, "a.copy", 10, 5 * HOUR);
  const first = job(copy);
  hit(copy);
  expect(job(copy)).toBe(first);
});

test("a segment and its length, an overlay and its sounds, go together", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  put(dir, "s.mkv", 1000, 3 * HOUR);
  // The length was written later, from a probe; the entry's age is its newest file's.
  put(dir, "s.seconds", 4, 2 * HOUR);
  put(dir, "o.mov", 1000, 4 * HOUR);
  put(dir, "o.json", 2, 4 * HOUR);
  put(dir, "keep.mkv", 1000, HOUR + 1);
  trim(dir, 1000, Date.now(), GRACE);
  expect(readdirSync(dir)).toEqual(["keep.mkv"]);
});

test("an overlay whose picture won't go keeps its sounds, and the trim goes on", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  // A folder by the .mov's name: rmSync refuses it, as Windows refuses an open file.
  mkdirSync(join(dir, "o.mov"));
  writeFileSync(join(dir, "o.mov", "x"), new Uint8Array(1000));
  const at = new Date(Date.now() - 3 * HOUR);
  utimesSync(join(dir, "o.mov"), at, at);
  put(dir, "o.json", 2, 3 * HOUR);
  put(dir, "older.mkv", 1000, 4 * HOUR);
  expect(() => trim(dir, 0, Date.now(), GRACE)).not.toThrow();
  // The reader finds the .mov with its .json beside it, or no .mov at all.
  expect(readdirSync(dir).sort()).toEqual(["o.json", "o.mov"]);
});

test("a half-written file is swept after an hour, never counted, never removed before", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  put(dir, "a.12-uuid.part.mkv", 5000, 2 * HOUR);
  put(dir, "b.mp4.12-0b7e.tmp.mp4", 5000, 2 * HOUR);
  put(dir, "c.seconds.12-uuid.part", 5, 2 * HOUR);
  put(dir, "d.12-uuid.part.mov", 5000, 60_000);
  put(dir, "e.wav", 1000, 2 * HOUR);
  trim(dir, 1000, Date.now(), GRACE);
  expect(readdirSync(dir).sort()).toEqual(["d.12-uuid.part.mov", "e.wav"]);
});

test("a folder that isn't there is nothing to trim", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  expect(() => trim(join(dir, "none"), 0)).not.toThrow();
});

// Sparse files: sizes past every cap without the disk. NTFS would reserve them.
test.skipIf(process.platform === "win32")(
  "every render folder is held to its cap, and the words are never touched",
  () => {
    dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
    const cache = join(dir, "cache");
    const folders = [
      "overlays",
      "segments",
      "segments-draft",
      "proxies",
      "streams",
      "masks",
      "music",
      "words",
    ];
    const now = Date.now();
    for (const f of folders) {
      for (const n of ["new", "old"]) {
        const file = put(join(cache, f), `${n}.bin`, 0, 0, now);
        truncateSync(file, 5 * 1024 ** 3);
        const at = new Date(now - (n === "new" ? 2 : 3) * HOUR);
        utimesSync(file, at, at);
      }
    }
    trimCache(dir, now);
    for (const f of folders) {
      expect(readdirSync(join(cache, f)).sort()).toEqual(
        f === "words" ? ["new.bin", "old.bin"] : [],
      );
    }
  },
);

// Sparse and links again, so not on Windows.
test.skipIf(process.platform === "win32")(
  "a folder that can't be read through is skipped, not thrown, and the rest are trimmed",
  () => {
    dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
    const overlays = join(dir, "cache", "overlays");
    mkdirSync(overlays, { recursive: true });
    symlinkSync("loop", join(overlays, "loop")); // statSync throws ELOOP
    const old = put(join(dir, "cache", "segments"), "old.mkv", 0, 0);
    truncateSync(old, 3 * 1024 ** 3);
    utimesSync(old, new Date(0), new Date(0));
    expect(() => trimCache(dir)).not.toThrow();
    expect(readdirSync(join(dir, "cache", "segments"))).toEqual([]);
  },
);

test("the frame-time checks are held to 1,000, four bytes each, the oldest going first (#626)", () => {
  dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
  const grids = join(dir, "cache", "grids");
  // A second apart: Windows doesn't keep a file's time to the millisecond.
  for (let i = 0; i < 1002; i++) put(grids, `${i}`, 4, 2 * HOUR + i * 1000);
  trimCache(dir);
  const left = readdirSync(grids);
  expect(left).toHaveLength(1000);
  expect(left).not.toContain("1001");
  expect(left).not.toContain("1000");
});

// It renders, as below. The output's two frame rates differ by a hair, which
// is what sends probe to read every frame's time.
test.skipIf(!Bun.which("ffmpeg"))(
  "a render doesn't read its own output's frame times (#626)",
  async () => {
    dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
    const path = join(dir, "src.mp4");
    Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "testsrc2=size=640x360:rate=30:duration=8", "-f", "lavfi"],
      ...["-i", "sine=duration=8", "-pix_fmt", "yuv420p", "-shortest", path],
    ]);
    const render = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render") as { run: (a: object) => Promise<string> };
    const saved = process.env.MOCKINGBIRD_HOME;
    try {
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      const out = join(dir, "out.mp4");
      const clips = [
        { from: 0, to: 3.37 },
        { from: 5, to: 7.21 },
      ];
      await render.run({ path, clips, out });
      // The source's, read once like every source's (#851), and not the output's.
      const grids = join(dir, "home", "cache", "grids");
      expect(readdirSync(grids)).toHaveLength(1);
      // Probed in full, it would have been read: the check above isn't of nothing.
      await probe(out);
      expect(readdirSync(grids)).toHaveLength(2);
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
    }
  },
  60_000,
);

test.skipIf(!!process.env.MOCKINGBIRD_INTEGRATION)(
  "unit tests run under a throwaway home, so their renders can't trim the real cache",
  () => {
    expect(mockingbirdHome()).toStartWith(join(tmpdir(), "mb-test-home-"));
  },
);

test.skipIf(process.platform === "win32")(
  "a render trims the home it started under, not the one set by the time it's done",
  async () => {
    dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
    const [mine, other] = ["mine", "other"].map((name) => {
      const segments = join(dir, name, "cache", "segments");
      const file = put(segments, "old.mkv", 0, 0);
      truncateSync(file, 3 * 1024 ** 3);
      utimesSync(file, new Date(0), new Date(0));
      return segments;
    }) as [string, string];
    const render = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render") as { run: (a: object) => Promise<string> };
    const saved = process.env.MOCKINGBIRD_HOME;
    try {
      process.env.MOCKINGBIRD_HOME = join(dir, "mine");
      // No such file: the render fails at once, and trims all the same.
      const done = render.run({ path: join(dir, "none.mp4"), clips: [{ from: 0, to: 1 }] });
      process.env.MOCKINGBIRD_HOME = join(dir, "other");
      await expect(done).rejects.toThrow();
      await Bun.sleep(20);
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
    }
    expect(readdirSync(mine)).toEqual([]);
    expect(readdirSync(other)).toEqual(["old.mkv"]);
  },
);

/** Over 1080 lines, so a draft reads it through a proxy. */
const large = (out: string) =>
  Bun.spawnSync([
    ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
    ...["-i", "testsrc2=size=2560x1440:rate=30:duration=2", "-pix_fmt", "yuv420p", out],
  ]);

const SOURCES: [string, (out: string) => unknown][] = [
  ["", (out) => copyFileSync(join(import.meta.dir, "../../../bench/fixtures/clip.mp4"), out)],
  [", through a proxy too", large],
];

// It renders, so it needs ffmpeg, which the Linux and Windows unit runners don't have.
for (const [through, source] of SOURCES) {
  test.skipIf(!Bun.which("ffmpeg"))(
    `a draft keeps its segments apart from a render's, and the next draft reuses them${through} (#587)`,
    async () => {
      dir = mkdtempSync(join(tmpdir(), "mb-cache-"));
      source(join(dir, "clip.mp4"));
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: object) => Promise<string> };
      const saved = process.env.MOCKINGBIRD_HOME;
      try {
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const project = join(dir, "edit.json");
        await tool("edit").run({
          project,
          ops: [{ op: "add", type: "clip", path: "clip.mp4", from: 0, to: 1.5 }],
        });
        expect(await tool("render").run({ project, draft: true })).toContain(
          "0 of 1 segments reused",
        );
        const cache = join(dir, "home", "cache");
        expect(
          readdirSync(join(cache, "segments-draft")).filter((f) => f.endsWith(".mkv")),
        ).toHaveLength(1);
        expect(readdirSync(cache)).not.toContain("segments");
        expect(await tool("render").run({ project, draft: true })).toContain(
          "1 of 1 segments reused",
        );
      } finally {
        if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = saved;
      }
    },
    60_000,
  );
}
