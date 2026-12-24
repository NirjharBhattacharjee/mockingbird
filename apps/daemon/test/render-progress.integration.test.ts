import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { probe } from "../src/inspect/probe.ts";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Call } from "../src/mcp/types.ts";

/** `render` says how far it is (#567), and a long clip renders in pieces an edit can reuse. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("render progress (integration)", () => {
  let dir = "";
  let src = "";
  let ntsc = "";
  let phone = "";
  let dropped = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  const savedChrome = process.env.MOCKINGBIRD_CHROME;
  /**
   * A phone's video, as an iPhone writes one: 30 frames a second on a 1/600 s
   * clock, two in five a tick late, so ffprobe says 30/1 against 30.0013 (#851).
   * `drop` leaves out the frame at 20 s, where a piece starts.
   */
  const makePhone = (file: string, drop = false) => {
    const late = "lt(mod(N*7919\\,5)\\,2)";
    const vf = drop
      ? `settb=1/600,select='not(eq(n\\,600))',setpts='PTS+${late}'`
      : `settb=1/600,setpts='N*20+${late}'`;
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...[
        "-i",
        "testsrc2=size=640x360:rate=30:duration=35",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=35",
      ],
      ...["-vf", vf, "-fps_mode", "passthrough", "-enc_time_base", "1/600"],
      ...["-video_track_timescale", "600", "-pix_fmt", "yuv420p", "-preset", "ultrafast"],
      ...["-shortest", file],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return file;
  };
  /** A test picture with a tone under it, `seconds` long at `rate` frames a second. */
  const make = (file: string, rate: string, seconds: number) => {
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", `testsrc2=size=640x360:rate=${rate}:duration=${seconds}`, "-f", "lavfi"],
      ...["-i", `sine=duration=${seconds}`, "-pix_fmt", "yuv420p", "-shortest", file],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return file;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-progress-"));
    // The pinned Chrome from the real home, for the text and the page drawn below.
    process.env.MOCKINGBIRD_CHROME = findChrome() ?? "";
    // A home of its own, so the segment cache starts empty and no real one is touched.
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    src = make(join(dir, "long.mp4"), "25", 30);
    ntsc = make(join(dir, "ntsc.mp4"), "30000/1001", 55);
    phone = makePhone(join(dir, "phone.mov"));
    dropped = makePhone(join(dir, "dropped.mov"), true);
  }, 30_000);
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    if (savedChrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
    else process.env.MOCKINGBIRD_CHROME = savedChrome;
    rmSync(dir, { recursive: true, force: true });
  });

  const render = () =>
    mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render") as {
      run: (a: Record<string, unknown>, call?: Call) => Promise<string>;
    };
  const heard = () => {
    const seen: [number, number][] = [];
    return { seen, call: { progress: (done: number, total: number) => seen.push([done, total]) } };
  };

  test("a cut out of a video reports its encoding as it goes", async () => {
    const { seen, call } = heard();
    // A draft, so it's encoded: a plain cut would be copied.
    await render().run({ path: src, clips: [{ from: 0, to: 20 }], draft: true }, call);
    // ffmpeg reports twice a second, and at its end.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(([d, t]) => t === 1 && d >= 0 && d <= 0.9)).toBe(true);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
  });

  test("a project's draft reports progress, and a trim re-renders one 10 s piece", async () => {
    const file = join(dir, "v", "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: src, from: 0, to: 30 }]);
    const { seen, call } = heard();
    const first = await render().run({ project: file, draft: true }, call);
    expect(first).toContain("0 of 3 segments reused");
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
    edit(file, [{ op: "trim", id: "c1", to: 28 }]);
    const again = await render().run({ project: file, draft: true });
    expect(again).toContain("2 of 3 segments reused");
  });

  test("a cut of more clips than one pass takes reports its progress across the batches", async () => {
    const { seen, call } = heard();
    // CLIPS_PER_PASS + 1 clips: rendered in two batches, then a pass over them both.
    const clips = Array.from({ length: 101 }, (_, i) => ({ from: i * 0.25, to: i * 0.25 + 0.2 }));
    await render().run({ path: src, clips, draft: true }, call);
    const heardOf = seen.map(([d]) => d);
    expect(heardOf.some((d) => d > 0 && d < 0.5)).toBe(true);
    // The pass over the batches is the second half, not 0 to 0.9 again.
    expect(heardOf.filter((d) => d >= 0.5).every((d) => d <= 0.95)).toBe(true);
    expect(heardOf.at(-1)).toBeGreaterThan(0.9);
  }, 120_000);

  /** A video's frames, counted, and its picture's length in seconds. */
  const picture = (file: string) => {
    const out = Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0"],
      ...["-show_entries", "stream=nb_read_frames,duration", "-of", "json", file],
    ]).stdout.toString();
    const [s] = JSON.parse(out).streams;
    return { frames: Number(s.nb_read_frames), seconds: Number(s.duration) };
  };
  /** A video's sound, in seconds. */
  const sound = (file: string) =>
    Number(
      Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-select_streams", "a:0"],
        ...["-show_entries", "stream=duration", "-of", "csv=p=0", file],
      ]).stdout.toString(),
    );
  /** Each frame of `a` against the same frame of `b`, by number: the least alike, in dB. */
  const leastAlike = (a: string, b: string) => {
    const by = (i: number) => `[${i}:v]setpts=N/(30*TB)[${"ab"[i]}]`;
    // Run in the folder, since a Windows path's colon would end the filter's option.
    Bun.spawnSync(
      [
        ...["ffmpeg", "-nostdin", "-v", "error", "-i", a, "-i", b, "-lavfi"],
        ...[`${by(0)};${by(1)};[a][b]psnr=stats_file=psnr.log`, "-f", "null", "-"],
      ],
      { cwd: dir },
    );
    const db = readFileSync(join(dir, "psnr.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => Number(/psnr_avg:(\S+)/.exec(l)?.[1]?.replace("inf", "99")));
    return Math.min(...db);
  };

  /** `clip` of `path` drafted whole and from a project in pieces: what the project said, and both pictures. */
  const both = async (name: string, path: string, clip: { from: number; to: number }) => {
    const whole = join(dir, `${name}-whole.mp4`);
    await render().run({ path, clips: [clip], draft: true, out: whole });
    const file = join(dir, name, "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path, ...clip }]);
    const said = await render().run({ project: file, draft: true });
    const pieces = said.slice(0, said.indexOf(" ("));
    return { said, whole, pieces, a: picture(whole), b: picture(pieces) };
  };

  test("a phone's video, its frames a tick off 30 a second, renders in pieces, frame for frame the whole (#622, #1036)", async () => {
    // Off the grid, so each piece opens at the frame on screen at its start.
    expect((await probe(phone)).grid).toBeUndefined();
    // So is one with a frame missing where a piece starts, which moves every frame after it.
    expect((await probe(dropped)).grid).toBeUndefined();
    const { said, whole, pieces, a, b } = await both("phone", phone, { from: 3.4, to: 31.75 });
    expect(said).toContain("0 of 3 segments reused");
    expect(b.frames).toBe(a.frames);
    expect(leastAlike(whole, pieces)).toBeGreaterThan(35);
    // Its first frame a tick late, and a frame at `to`: the cut is as long as the sound.
    const late = await both("late", phone, { from: 3.3, to: 31.7 });
    expect(late.b.frames).toBe(852);
    const gap = await both("dropped", dropped, { from: 3.4, to: 31.75 });
    expect(gap.said).toContain("0 of 3 segments reused");
    expect(gap.b.frames).toBe(gap.a.frames);
    expect(leastAlike(gap.whole, gap.pieces)).toBeGreaterThan(35);
  }, 60_000);

  test("a trim that leaves the last piece a frame short still renders in pieces, frame for frame (#622)", async () => {
    // The whole runs to 28.84 s from a first frame at 0.04 s; a last piece read to `to` stops at 28.8 s.
    const { said, whole, pieces, a, b } = await both("short", src, { from: 0.004, to: 28.812 });
    expect(said).toContain("of 3 segments reused");
    expect(b.frames).toBe(a.frames);
    expect(leastAlike(whole, pieces)).toBeGreaterThan(35);
    // It reads its picture past `to`, and its sound still ends there.
    expect(sound(pieces)).toBeCloseTo(sound(whole), 2);
  }, 60_000);

  test.skipIf(!findChrome())(
    "a project's draft reports its page, its text and its sound's mix and level (#622)",
    async () => {
      const page = join(dir, "card.html");
      writeFileSync(page, '<body style="margin:0;background:transparent"></body>');
      const file = join(dir, "drawn", "project.json");
      edit(file, [
        { op: "add", type: "clip", id: "c1", path: src, from: 0, to: 20 },
        { op: "add", type: "text", text: "Hello", from: 1, to: 3 },
        { op: "add", type: "overlay", page, from: 4, to: 5 },
        { op: "set", look: { skipped: true } },
      ]);
      const { seen, call } = heard();
      await render().run({ project: file, draft: true }, call);
      const told = seen.map(([d]) => d);
      // The page before the render, its text drawn before the encoding, the sound after it.
      expect(told[0]).toBe(0.05);
      // And during the page's capture, frame by frame, not only when it's done (#734).
      expect(told.filter((d) => d > 0.05 && d < 0.1).length).toBeGreaterThan(0);
      expect(told.some((d) => d > 0.1 && d <= 0.1 + 0.9 * 0.05)).toBe(true);
      expect(told.some((d) => d > 0.1 + 0.9 * 0.9 && d < 1)).toBe(true);
      expect(told.at(-1)).toBe(1);
      expect(told.every((d, i) => i === 0 || d >= (told[i - 1] as number))).toBe(true);
    },
    60_000,
  );

  test("at 29.97 a clip in pieces has the whole's frames, none repeated at a join", async () => {
    // Each 10 s piece is 299.7 frames: rounded on its own, the picture fell behind the sound.
    const whole = join(dir, "whole.mp4");
    await render().run({ path: ntsc, clips: [{ from: 0, to: 54.3 }], draft: true, out: whole });
    const file = join(dir, "ntsc", "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: ntsc, from: 0, to: 54.3 }]);
    const said = await render().run({ project: file, draft: true });
    expect(said).toContain("0 of 5 segments reused");
    const pieces = said.slice(0, said.indexOf(" ("));
    const [a, b] = [picture(whole), picture(pieces)];
    expect(b.frames).toBe(a.frames);
    expect(b.seconds).toBeCloseTo(a.seconds, 2);
    // A frame repeated at a join puts every frame after it one behind the whole's.
    expect(leastAlike(whole, pieces)).toBeGreaterThan(35);
  }, 60_000);
});
