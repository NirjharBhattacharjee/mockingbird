import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubjectMatte } from "@mockingbird/matte";
import { cancellable } from "@mockingbird/motion/children";
import { effectFilters, masked } from "../src/effects/filters.ts";
import { unmaskSubjects } from "../src/effects/subject.ts";
import { MODNET_FILE } from "../src/install/download.ts";
import { render } from "../src/render/cut.ts";
import { outTimes } from "../src/render/progress.ts";
import { subjectMasks } from "../src/render/subjects.ts";

test("a sound-only pass keeps a subject-masked reverse's sound, without the matte (#292)", () => {
  const effects = unmaskSubjects([{ name: "reverse", mask: { shape: "subject" } }]);
  expect(effectFilters(effects).audio).toBe("areverse");
  // Nothing left for the graph to read a matte for.
  expect(masked(effects)).toBe(false);
});

test("a time ffmpeg reports before its last is left out (#743)", async () => {
  const seen: number[] = [];
  const report = "out_time_us=N/A\nout_time_us=2000000\nout_time_us=1500000\nout_time_us=3000000\n";
  await outTimes(new Response(report).body as ReadableStream<Uint8Array>, (s) => seen.push(s));
  expect(seen).toEqual([2, 3]);
});

/** Real ffmpeg, and a matte that is the frame's own bytes: no model. */
describe.skipIf(!Bun.which("ffmpeg"))("a subject mask's progress (#743)", () => {
  let dir = "";
  let src = "";
  let frames = 0;
  const saved = process.env.MOCKINGBIRD_HOME;
  const load = spyOn(SubjectMatte, "load");
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-subject-"));
    process.env.MOCKINGBIRD_HOME = dir;
    mkdirSync(join(dir, "models"));
    mkdirSync(join(dir, "cache", "masks"), { recursive: true });
    writeFileSync(join(dir, "models", MODNET_FILE.file), "not a model");
    load.mockResolvedValue({
      matte: async (rgb: Uint8Array, width: number, height: number) => {
        frames++;
        await Bun.sleep(1);
        return rgb.slice(0, width * height);
      },
    } as unknown as SubjectMatte);
    src = join(dir, "src.mp4");
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", "testsrc2=size=320x180:rate=10:duration=20", "-pix_fmt", "yuv420p", src],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  });
  afterAll(() => {
    load.mockRestore();
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const job = (from: number, to: number) => ({
    ...{ path: src, from, to, size: "320x180", fps: 10, prefix: "", home: dir },
  });
  const rises = (seen: number[]) => seen.every((f, i) => f >= (seen[i - 1] ?? 0) && f <= 1);

  test("masks share the bar by their frames, and one cached or used twice takes none", async () => {
    const seen: number[] = [];
    const hear = (f: number) => seen.push(f);
    // 10 and 30 frames to make, the second used twice, for a render of 640: half the work.
    const jobs = [job(0, 1), job(1, 4), job(1, 4)];
    const first = await subjectMasks(jobs, 640, () => {}, hear);
    expect(first.files[1]).toBe(first.files[2] as string);
    expect(rises(seen)).toBe(true);
    // The first mask's end is a quarter of the masks' half, reached a frame at a time.
    expect(seen[0]).toBeCloseTo(0.5 / 40);
    expect(seen).toContain(0.125);
    expect(seen.length).toBeGreaterThanOrEqual(40);
    expect(seen.at(-1)).toBe(0.5);
    first.progress?.(0);
    first.progress?.(1);
    expect(seen.slice(-2)).toEqual([0.5, 1]);

    // All cached: nothing said, and the render has the whole bar.
    seen.length = 0;
    const made = frames;
    const again = await subjectMasks(jobs, 640, () => {}, hear);
    expect(again.files).toEqual(first.files);
    expect(frames).toBe(made);
    expect(seen).toEqual([]);
    again.progress?.(0.25);
    expect(seen).toEqual([0.25]);

    // One cached, one not: only the new one's frames count.
    seen.length = 0;
    await subjectMasks([job(0, 1), job(4, 5)], 160, () => {}, hear);
    expect(seen[0]).toBeCloseTo(0.5 / 10);
    expect(seen.at(-1)).toBe(0.5);
  });

  test("a render goes through the mask's frames, then its own", async () => {
    const seen: number[] = [];
    const effects = [{ name: "blur", mask: { shape: "subject" } }];
    await render(src, [{ from: 5, to: 7, effects }], {
      out: join(dir, "out.mp4"),
      progress: (f) => seen.push(f),
    });
    expect(rises(seen)).toBe(true);
    // 20 frames of mask for 20 of render.
    const mask = 16 / 17;
    expect(seen.filter((f) => f < mask).length).toBeGreaterThanOrEqual(19);
    expect(seen.at(-1)).toBeGreaterThan(mask);
  });

  test("cancelled partway, it stops within a few frames and leaves nothing in the cache", async () => {
    const before = readdirSync(join(dir, "cache", "masks")).sort();
    const stop = new AbortController();
    const start = frames;
    const seen: number[] = [];
    const made = cancellable(stop.signal, () =>
      subjectMasks(
        [job(0, 20)],
        200,
        () => {},
        (f) => {
          seen.push(f);
          if (seen.length === 5) stop.abort();
        },
      ),
    );
    const end = made.then(
      () => "made",
      () => "stopped",
    );
    expect(await end).toBe("stopped");
    expect(frames - start).toBeLessThan(5 + 10);
    expect(readdirSync(join(dir, "cache", "masks")).sort()).toEqual(before);
  });
});
