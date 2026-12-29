import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../src/inspect/probe.ts";
import { render } from "../src/render/cut.ts";
import { room } from "../src/render/room.ts";
import type { Clip } from "../src/render/types.ts";

/**
 * An edit with more in it than this computer has the memory for is rendered in parts (#1356), and
 * has the frames and the sound it has whole. `memory` is made small enough for that here, so the
 * footage needn't be big.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a render in parts (integration)", () => {
  let dir = "";
  let deep = "";
  let plain = "";
  const home = process.env.MOCKINGBIRD_HOME;
  const [W, H] = [320, 180];
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  /** 20 s at 30 a second, each frame's number in its top strip, a bit in each 20 pixels, under a rising tone. */
  const numbered = (name: string, pix: string, picture: string) => {
    const file = join(dir, name);
    ffmpeg(
      ...["-f", "lavfi", "-i", `${picture}s=${W}x${H}:r=30:d=20`],
      ...["-f", "lavfi", "-i", "color=black:s=16x2:r=30:d=20"],
      ...["-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*(200*t+20*t*t))':d=20:s=48000"],
      "-filter_complex",
      "[1]format=gray,geq=lum='16+219*gt(bitand(N,pow(2,X)),0)',scale=320:40:flags=neighbor[n];[0][n]overlay",
      ...["-c:v", "libx264", "-preset", "veryfast", "-g", "15", "-pix_fmt", pix, file],
    );
    return file;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-parts-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    // 10-bit can't be copied, so it's encoded.
    deep = numbered("deep.mp4", "yuv420p10le", "color=gray:");
    // A few frames of a flat picture are too small a file for ffprobe to know, and the copy is given up.
    plain = numbered("plain.mp4", "yuv420p", "testsrc2=");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  type Options = NonNullable<Parameters<typeof render>[2]>;
  const numbers = (file: string) => {
    const strip = "crop=320:20:0:10,scale=16:1:flags=area,format=gray";
    const bits = ffmpeg(
      ...["-i", file, "-vf", strip, "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: bits.length / 16 }, (_, i) =>
      [...bits.subarray(i * 16, i * 16 + 16)].reduce((n, v, b) => n + (v > 127 ? 2 ** b : 0), 0),
    );
  };
  const gray = (file: string) =>
    ffmpeg("-i", file, "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-");
  const sound = (file: string) =>
    new Float32Array(new Uint8Array(ffmpeg("-i", file, "-ac", "1", "-f", "f32le", "-")).buffer);
  /** The most the two sounds differ by at any sample: a millisecond out of step is 0.3 or more. */
  const apart = (a: string, b: string) => {
    const [x, y] = [sound(a), sound(b)];
    expect(Math.abs(x.length - y.length)).toBeLessThanOrEqual(8);
    return x.reduce((m, v, i) => Math.max(m, Math.abs(v - (y[i] ?? v))), 0);
  };
  /** Room for `n` of `clips` in one ffmpeg, and no more. */
  const roomFor = async (n: number, clips: Clip[], file: string) => {
    const p = await probe(file);
    const look = { size: `${W}x${H}`, fps: 30, memory: 0 };
    return room(look, () => p).needs(clips.slice(0, n)) + 1;
  };
  /** `clips` rendered whole and with room for `n` of them: the two files, and what the second said. */
  const both = async (name: string, file: string, clips: Clip[], n: number, how: Options = {}) => {
    const out = (as: string) => join(dir, `${name}-${as}.mp4`);
    const go = (as: string, memory: number) =>
      render(file, structuredClone(clips), {
        ...structuredClone(how),
        ...{ fps: 30, memory, out: out(as) },
      });
    await go("whole", Number.POSITIVE_INFINITY);
    const said = await go("parts", await roomFor(n, clips, file));
    return { whole: out("whole"), parts: out("parts"), said };
  };
  /**
   * `clips` rendered in a process of its own, as Bun looks for programs on the PATH it started with:
   * what it said, and each ffmpeg that encoded a picture. One whose arguments have `on` in them runs
   * `instead`; `$STOP` made there cancels the render.
   */
  const watched = (
    name: string,
    file: string,
    clips: Clip[],
    how: Options,
    [on, instead]: [string, string] = ["", ""],
  ) => {
    const [bin, home] = [mkdtempSync(join(dir, "bin-")), join(dir, `${name}-home`)];
    const [log, stop, out] = [join(bin, "calls.txt"), join(bin, "stop"), join(dir, `${name}.mp4`)];
    const other = on && `case "$*" in *${on}*) ${instead};; esac\n`;
    const stub = `#!/bin/sh\necho "$*" >> '${log}'\n${other}exec '${Bun.which("ffmpeg")}' "$@"\n`;
    writeFileSync(join(bin, "ffmpeg"), stub);
    chmodSync(join(bin, "ffmpeg"), 0o755);
    const src = (path: string) => JSON.stringify(join(import.meta.dir, path));
    const given = [file, clips, { fps: 30, ...how, out }].map((x) => JSON.stringify(x)).join();
    const script = `import { existsSync } from "node:fs";
      import { cancellable } from ${src("../../../packages/motion/src/children.ts")};
      import { render } from ${src("../src/render/cut.ts")};
      const call = new AbortController();
      const timer = setInterval(() => existsSync(process.env.STOP) && call.abort(), 20);
      try { console.log(await cancellable(call.signal, () => render(${given}))); }
      finally { clearInterval(timer); }`;
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STOP: stop };
    const ran = Bun.spawnSync([process.execPath, "-e", script], {
      env: { ...env, MOCKINGBIRD_HOME: home },
    });
    const [said, error] = [ran.stdout.toString(), ran.stderr.toString()];
    const calls = readFileSync(log, "utf8").split("\n");
    const encodes = calls.filter((c) => c.includes("libx264"));
    return { out, said, error, code: ran.exitCode, encodes, home };
  };
  /** The same clips in one ffmpeg. */
  const whole = async (name: string, file: string, clips: Clip[], how: Options = {}) => {
    const out = join(dir, `${name}-whole.mp4`);
    await render(file, structuredClone(clips), {
      ...{ fps: 30, memory: Number.POSITIVE_INFINITY, out },
      ...structuredClone(how),
    });
    return out;
  };
  const posix = test.skipIf(process.platform === "win32");

  /** `n` clips that start and end at word edges, off the frames, each its own length. */
  const words = (n: number, more: (i: number) => Partial<Clip> = () => ({})): Clip[] =>
    Array.from({ length: n }, (_, i) => {
      const ms = (t: number) => Math.round(t * 1000) / 1000;
      const from = ms((i * 7.137) % 18);
      return { from, to: ms(from + 0.5 + ((i * 377) % 509) / 1000), ...more(i) };
    });

  test("only cuts: every frame once, and the sound in step at each join", async () => {
    const { whole, parts, said } = await both("cuts", deep, words(23), 4, { cache: true });
    const [, segments = 0] = (said.match(/0 of (\d+) segments reused/) ?? []).map(Number);
    expect(segments).toBeGreaterThanOrEqual(6);
    expect(numbers(whole).length).toBeGreaterThan(400);
    expect(numbers(parts)).toEqual(numbers(whole));
    expect(apart(whole, parts)).toBeLessThan(0.1);
  }, 120_000);

  test("fades, J and L cuts, a speed and a layer over many of them", async () => {
    const clips = words(24, (i) => ({
      ...(i % 5 === 2 && { transition: { type: "fade", duration: 0.2 } }),
      ...(i === 8 && { speed: 1.5 }),
    }));
    // The sound of clip 10 leads its picture, and clip 15's goes on under the next.
    const [j, k, l, m] = [clips[10], clips[9], clips[15], clips[16]] as [Clip, Clip, Clip, Clip];
    j.from += 0.3;
    j.to += 0.3;
    j.sound = { from: j.from - 0.2, to: j.to };
    k.sound = { from: k.from, to: k.to - 0.2 };
    l.sound = { from: l.from, to: l.to + 0.2 };
    m.sound = { from: m.from + 0.2, to: m.to };
    const adjust = [{ from: 4, to: 14, effects: [{ name: "color", exposure: 0.1 }] }];
    const how = { adjust, cache: true };
    const { whole, parts, said } = await both("mixed", deep, clips, 4, how);
    expect(said).toMatch(/0 of \d+ segments reused/);
    const [a, b] = [gray(whole), gray(parts)];
    expect(b.length).toBe(a.length);
    // A frame early or late changes a whole bit of the strip, 200 levels over 1 in 144 or more.
    const size = W * H;
    const off: number[] = [];
    for (let f = 0; f < a.length / size; f++) {
      let sum = 0;
      for (let p = f * size; p < (f + 1) * size; p++) {
        sum += Math.abs((a[p] as number) - (b[p] as number));
      }
      if (sum / size > 0.6) off.push(f);
    }
    expect(off).toEqual([]);
    expect(apart(whole, parts)).toBeLessThan(0.1);
  }, 120_000);

  posix(
    "clips that transitions join all through are tried together",
    async () => {
      const clips = words(8, (i) => (i ? { transition: { type: "fade", duration: 0.2 } } : {}));
      const memory = await roomFor(3, clips, deep);
      const parts = watched("joined", deep, clips, { memory });
      expect(parts.encodes.length).toBe(1);
      const one = await whole("joined", deep, clips);
      expect(gray(parts.out).length).toBe(gray(one).length);
    },
    60_000,
  );

  posix(
    "an edit that isn't a project goes in parts too, and keeps nothing for next time",
    async () => {
      const clips = words(23);
      const memory = await roomFor(4, clips, deep);
      const parts = watched("plain-parts", deep, clips, { memory });
      expect(parts.encodes.length).toBeGreaterThanOrEqual(6);
      expect(parts.said).not.toContain("segments");
      expect(existsSync(join(parts.home, "cache", "segments"))).toBe(false);
      const one = await whole("plain-parts", deep, clips);
      expect(numbers(parts.out)).toEqual(numbers(one));
      expect(apart(one, parts.out)).toBeLessThan(0.1);
      // A clip on its own can't be parted, however little there is for it.
      expect(watched("alone", deep, clips.slice(0, 1), { memory: 1 }).encodes.length).toBe(1);
    },
    120_000,
  );

  posix(
    "clips that fit, but not with the layer over them, are joined before it goes on",
    async () => {
      const clips = words(4);
      const adjust = [{ from: 0, to: 2.7, effects: [{ name: "color", exposure: 0.1 }] }];
      const memory = await roomFor(4, clips, deep);
      const parts = watched("under", deep, clips, { memory, adjust });
      expect(parts.encodes.map((c) => c.includes("batch-0.mkv"))).toEqual([true, false]);
      const one = await whole("under", deep, clips, { adjust });
      expect(numbers(parts.out)).toEqual(numbers(one));
      expect(apart(one, parts.out)).toBeLessThan(0.1);
    },
    60_000,
  );

  posix(
    "what can be copied still is, its ends encoded a few at a time",
    async () => {
      const clips = words(12, (i) => ({ to: ((i * 7.137) % 18) + 2 }));
      const memory = await roomFor(3, clips, plain);
      const parts = watched("copied", plain, clips, { memory, cache: true });
      expect(parts.said).not.toContain("segments");
      expect(parts.encodes.length).toBeGreaterThan(3);
      expect(parts.encodes.every((c) => c.includes("/encoded-"))).toBe(true);
      const one = await whole("copied", plain, clips);
      expect(numbers(parts.out)).toEqual(numbers(one));
      expect(apart(one, parts.out)).toBeLessThan(0.1);

      // One that can't be made, for any reason but the memory, is drawn in parts as the rest is.
      const failing: [string, string] = ["/encoded-", "echo 'Invalid data' >&2; exit 1"];
      const drawn = watched("not-copied", plain, clips, { memory }, failing);
      expect(drawn.encodes.filter((c) => !c.includes("/encoded-")).length).toBeGreaterThan(3);
      expect(numbers(drawn.out)).toEqual(numbers(one));
    },
    120_000,
  );

  posix(
    "a copy killed for its memory isn't tried again whole, which takes more",
    () => {
      const clip = { from: 1.1, to: 6.1 };
      const killed = watched("killed", plain, [clip], {}, ["/encoded-", "kill -9 $$"]);
      expect(killed.error).toContain("this computer ran out of memory. Close other apps");
      expect(killed.code).not.toBe(0);
      expect(killed.encodes.length).toBe(1);
      // Nor is one the user cancelled.
      const wait = 'touch "$STOP"; sleep 30';
      const stopped = watched("cancelled", plain, [clip], {}, ["/encoded-", wait]);
      expect(stopped.error).toContain("cancelled");
      expect(stopped.encodes.length).toBe(1);
    },
    60_000,
  );

  test("a clip too long to play backwards is refused before anything is made", async () => {
    const clip = (to: number) => [{ from: 0, to, effects: [{ name: "reverse" }] }];
    const memory = await roomFor(1, clip(4), deep);
    const out = join(dir, "long-back.mp4");
    await expect(render(deep, clip(9), { fps: 30, memory, out })).rejects.toThrow(
      "It lasts 9.0 s, and at 320x180 this computer has room for 4.0 s.",
    );
    expect(existsSync(out)).toBe(false);
    expect(await render(deep, clip(4), { fps: 30, memory, out })).toContain("long-back.mp4");
  }, 60_000);

  test("a clip played backwards in two, the later half first, is the one it was", async () => {
    const effects = [{ name: "reverse" }];
    const go = async (name: string, clips: Clip[]) => {
      const out = join(dir, `${name}.mp4`);
      await render(deep, clips, { fps: 30, out });
      return out;
    };
    const one = await go("back", [{ from: 2, to: 6, effects }]);
    const two = await go("back-split", [
      { from: 4, to: 6, effects },
      { from: 2, to: 4, effects },
    ]);
    expect(numbers(two)).toEqual(numbers(one));
    expect(numbers(one)).toEqual(Array.from({ length: 120 }, (_, i) => 179 - i));
    expect(apart(one, two)).toBeLessThan(0.1);
  }, 120_000);
});
