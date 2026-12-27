import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { soundFrames } from "../src/inspect/sound-frames.ts";
import { render } from "../src/render/cut.ts";

/** A held note runs on over the joins of a long clip cut in pieces (#1091). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("pieces' sound (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  const NOTE = 441;
  /** 26 s of a pure note under a picture at `rate`, through `picture` and written with `more`: an .mp4, or as `name` ends. */
  const source = (name: string, rate: string, picture = "null", ...more: string[]) => {
    const file = join(dir, name.includes(".") ? name : `${name}.mp4`);
    // Named, as an .mkv's default is Vorbis on Linux, whose frames differ in length: see framesFrom.
    ffmpeg(
      ...["-f", "lavfi", "-i", `testsrc2=s=160x120:r=${rate}:d=26`],
      ...["-f", "lavfi", "-i", `aevalsrc='0.3*sin(2*PI*${NOTE}*t)':d=26:s=48000`],
      ...[
        "-vf",
        picture,
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "ultrafast",
        "-c:a",
        "aac",
        ...more,
        file,
      ],
    );
    return file;
  };
  const sound = (file: string) =>
    new Float32Array(new Uint8Array(ffmpeg("-i", file, "-ac", "1", "-f", "f32le", "-")).buffer);
  /** The clip from `from` in one pass, and in three pieces. */
  const both = async (file: string, from: number, fps: number) => {
    const clip = { from, to: 25.5, effects: [{ name: "vignette" }] };
    const out = (name: string) => join(dir, `${name}.mp4`);
    for (const f of ["whole", "pieces"]) rmSync(out(f), { force: true });
    await render(file, [structuredClone(clip)], { fps, draft: true, out: out("whole") });
    const said = await render(file, [structuredClone(clip)], {
      ...{ fps, draft: true, out: out("pieces"), cache: true },
    });
    expect(said).toMatch(/ of 3 segments reused/);
    return [sound(out("whole")), sound(out("pieces"))] as const;
  };
  /** The biggest break in the note, as a share of its level: a pure one has none, wherever it starts. */
  const broken = (x: Float32Array) => {
    const k = 2 * Math.cos((2 * Math.PI * NOTE) / 48000);
    // Not the first and last tenth of a second, where the encoder starts and stops.
    const mid = x.subarray(4800, x.length - 4800);
    const level = mid.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    let most = 0;
    for (let i = 1; i < mid.length - 1; i++) {
      const [a = 0, b = 0, c = 0] = [mid[i - 1], mid[i], mid[i + 1]];
      most = Math.max(most, Math.abs(a + c - k * b));
    }
    return most / level;
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-piece-sound-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  const phone = "settb=1/90000,setpts='PTS+(mod(N*7,11)-5)*0.001/TB'";
  test.each([
    ["24 fps", 24, "null", []],
    ["30 fps", 30, "null", []],
    ["60 fps", 60, "null", []],
    ["a phone's", 30, phone, ["-fps_mode", "passthrough"]],
  ] as [string, number, string, string[]][])(
    "%s: from a frame's time, the sound is what one pass gives",
    async (name, fps, picture, more) => {
      const file = source(name.replace(/\W/g, ""), String(fps), picture, ...more);
      const [whole, pieces] = await both(file, 1, fps);
      expect(pieces.length).toBe(whole.length);
      const off = whole.reduce((m, v, i) => Math.max(m, Math.abs(v - (pieces[i] as number))), 0);
      expect(off).toBeLessThan(0.005);
    },
    60_000,
  );

  test("from between two frames it's all moved alike, by half a frame at most, with no break", async () => {
    const file = source("between", "30");
    for (const from of [1.013, 1.021]) {
      const [whole, pieces] = await both(file, from, 30);
      // A sample at a join is all that rounding may add: 0.06 of this note.
      expect(broken(pieces)).toBeLessThan(0.15);
      // Where the note stands, half way in and right after the start: moved by one amount.
      const at = (x: Float32Array, i: number) => {
        const w = (2 * Math.PI * NOTE) / 48000;
        let [c, s] = [0, 0];
        for (let k = i; k < i + 4800; k++) {
          c += (x[k] as number) * Math.cos(w * k);
          s += (x[k] as number) * Math.sin(w * k);
        }
        return Math.atan2(c, s) / w;
      };
      const [early, late] = [9600, 960_000].map((i) => at(pieces, i) - at(whole, i));
      const turn = 48000 / NOTE;
      const moved = (late as number) - (early as number);
      expect(Math.abs(moved - Math.round(moved / turn) * turn)).toBeLessThan(2.5);
    }
  }, 60_000);

  // Its times are in whole milliseconds, and each piece went by one of them: up to 32 samples off.
  test.each([
    ["24 fps", "24", []],
    ["29.97 fps", "30000/1001", []],
    ["30 fps", "30", []],
    ["60 fps", "60", []],
    // Of another length, and starting a little before the file does.
    ["30 fps with MP3 sound", "30", ["-c:a", "libmp3lame"]],
    ["30 fps, its sound from 0.4567 s on", "30", ["-af", "asetpts=PTS+0.4567/TB"]],
  ] as [string, string, string[]][])(
    "an .mkv at %s has no break either (#1148)",
    async (name, rate, more) => {
      const file = source(`${name.replace(/\W/g, "")}.mkv`, rate, "null", ...more);
      const fps = rate === "30000/1001" ? 29.97 : Number(rate);
      // From on a frame, and between two.
      for (const from of [1, 1.013]) {
        const [, pieces] = await both(file, from, fps);
        expect(broken(pieces)).toBeLessThan(0.1);
      }
    },
    60_000,
  );

  test("a track whose times wobble by 0.7 ms has no break either", async () => {
    const wobble = "(mod(N*7\\,11)-5)*7";
    const file = source(
      ...(["wobble", "30", "null"] as const),
      ...["-bsf:a", `setts=pts=PTS+${wobble}:dts=PTS+${wobble}`],
    );
    const [, pieces] = await both(file, 1, 30);
    expect(broken(pieces)).toBeLessThan(0.15);
  }, 60_000);

  test("a read of where the sound frames are that's cancelled isn't kept, nor another's answer", async () => {
    const file = source("cancelled.mkv", "30", "null", "-c:a", "aac");
    const stop = new AbortController();
    const first = cancellable(stop.signal, () => soundFrames(file, 0)).catch(() => {});
    const beside = soundFrames(file, 0);
    stop.abort();
    await first;
    expect((await beside)?.every).toBeCloseTo(1024 / 48000, 9);
    expect((await soundFrames(file, 0))?.every).toBeCloseTo(1024 / 48000, 9);
  });

  // The stand-in is a shell script, and Windows has none.
  test.skipIf(process.platform === "win32")(
    "with that read failing it still renders, and keeps no piece for the next one to use",
    async () => {
      const file = source("failing.mkv", "30");
      const spawn = Bun.spawn;
      const [bin, segments] = [join(dir, "bin"), join(dir, "home", "cache", "segments-draft")];
      mkdirSync(bin);
      const real = Bun.which("ffprobe");
      const script = `#!/bin/sh\ncase "$*" in *%+6*) exit 1;; esac\nexec "${real}" "$@"\n`;
      writeFileSync(join(bin, "ffprobe"), script, { mode: 0o755 });
      const clip = { from: 1.013, to: 25.5, effects: [{ name: "vignette" }] };
      const out = join(dir, "failing-out.mp4");
      const draw = () =>
        render(file, [structuredClone(clip)], { fps: 30, draft: true, out, cache: true });
      const kept = () => (existsSync(segments) ? readdirSync(segments).length : 0);
      const before = kept();
      try {
        // Bun.spawn looks programs up on the PATH the process started with, unless given an env.
        const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
        Bun.spawn = ((cmd: string[], o?: object) => spawn(cmd, { env, ...o })) as typeof spawn;
        expect(await draw()).not.toContain("segments reused");
      } finally {
        Bun.spawn = spawn;
      }
      expect(sound(out).length / 48000).toBeCloseTo(24.5, 1);
      expect(kept()).toBe(before);
      rmSync(out);
      expect(await draw()).toContain("0 of 3 segments reused");
      expect(broken(sound(out))).toBeLessThan(0.1);
    },
    60_000,
  );
});
