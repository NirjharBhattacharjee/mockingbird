import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/install/chrome.ts";
import { render } from "../src/render/cut.ts";
import type { Clip } from "../src/render/types.ts";

/**
 * A cached render cut where its clips say (#890) has the picture and the sound
 * one pass gives, at every seam.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("segments' seams (integration)", () => {
  let dir = "";
  // In the real home, which the empty one below hides.
  const chrome = findChrome();
  const saved = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
  const [W, H] = [160, 120];
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-seams-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    if (chrome) process.env.MOCKINGBIRD_CHROME = chrome;
  });
  afterAll(() => {
    for (const [i, name] of ["MOCKINGBIRD_HOME", "MOCKINGBIRD_CHROME"].entries()) {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    }
    rmSync(dir, { recursive: true, force: true });
  });

  /** 22 s whose every frame has its own brightness, 4 from the last one's, under a rising tone. */
  const source = (rate: string) => {
    const file = join(dir, `${rate.replace("/", "-")}.mp4`);
    const lum = `color=black:s=${W}x${H}:r=${rate}:d=22,format=gray,geq=lum='60+4*mod(N,30)+X/8'`;
    const tone = "aevalsrc='0.3*sin(2*PI*(200*t+20*t*t))':d=22:s=48000";
    ffmpeg(
      ...["-f", "lavfi", "-i", lum, "-f", "lavfi", "-i", tone],
      ...["-pix_fmt", "yuv420p", "-crf", "4", "-y", file],
    );
    return file;
  };
  const frames = (file: string) => {
    const all = ffmpeg(
      ...["-i", file, "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
    );
    return Array.from({ length: all.length / (W * H) }, (_, i) =>
      all.subarray(i * W * H, (i + 1) * W * H),
    );
  };
  const sound = (file: string) =>
    new Float32Array(new Uint8Array(ffmpeg("-i", file, "-ac", "1", "-f", "f32le", "-")).buffer);

  for (const [rate, fps] of [
    ["30000/1001", 29.97],
    ["60", 60],
  ] as const) {
    test(`${fps} fps: a seam beside a fade, a J and an L cut, an insert, a speed, and under a caption`, async () => {
      const file = source(rate);
      const f = Math.round(fps);
      /** `n` frames of the source from `from` s, 7.1 s or more, so each clip marks an end. */
      const clip = (from: number, n: number, more: Partial<Clip> = {}): Clip => ({
        ...{ from, to: from + (n / fps) * (more.speed ?? 1), ...more },
      });
      const n = Math.ceil(7.1 * f);
      const [j, l] = [clip(6, n + 3), clip(9, n + 5)];
      const lead = 12 / fps;
      const clips = [
        clip(1, n), // |
        clip(2, n + 1, { speed: 1.5 }), // |
        clip(3, n + 2),
        clip(8, n, { transition: { type: "dissolve", duration: 10 / fps } }), // |
        // A J cut into the second of these, then an L cut out of the third.
        { ...clip(2, n), sound: { from: 2, to: 2 + n / fps - lead } },
        { ...j, sound: { from: j.from - lead, to: j.to } }, // |
        { ...l, sound: { from: l.from, to: l.to + lead } },
        { ...clip(4, n), sound: { from: 4 + lead, to: 4 + n / fps } }, // |
        // An insert plays across this edge.
        clip(12, n),
        clip(5, n + 1), // |
        clip(0.5, f),
      ];
      const starts = (cs: Clip[]) => {
        let at = 0;
        return cs.map((c) => {
          at -= c.transition?.duration ?? 0;
          const start = at;
          at += (c.to - c.from) / (c.speed ?? 1);
          return start;
        });
      };
      const insert = (cs: Clip[]) => {
        const edge = starts(cs).at(-2) as number;
        return { path: file, from: edge - 15 / fps, to: edge + 9 / fps };
      };
      const out = (name: string) => join(dir, `${f}-${name}.mp4`);
      // A caption over the first seam, and a text over the second.
      const [, first = 0, second = 0] = starts(clips);
      const srt = (t: number) =>
        new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace(".", ",");
      const over = {
        fps,
        inserts: [insert(clips)],
        ...(chrome && {
          captions: `1\n${srt(first - 0.5)} --> ${srt(first + 0.7)}\nMMMM\n`,
          texts: [{ text: "WWWW", from: second - 0.4, to: second + 0.3, y: 0.3 }],
        }),
      };
      const go = (name: string, cs: Clip[], how: object) =>
        render(file, structuredClone(cs), { ...structuredClone(how), out: out(name) } as Parameters<
          typeof render
        >[2]);
      await go("whole", clips, over);
      expect(await go("joined", clips, { ...over, cache: true })).toContain(
        "0 of 7 segments reused",
      );

      const [whole, joined] = [frames(out("whole")), frames(out("joined"))];
      expect(joined.length).toBe(whole.length);
      const off = whole.flatMap((a, i) => {
        const b = joined[i] as Uint8Array;
        const d = a.reduce((sum, v, k) => sum + Math.abs(v - (b[k] as number)), 0) / a.length;
        // A frame early or late is 4 off.
        return d > 1.5 ? [`frame ${i}: ${d.toFixed(1)}`] : [];
      });
      expect(off).toEqual([]);
      const [a, b] = [sound(out("whole")), sound(out("joined"))];
      // A segment's sound is whole samples, and at 29.97 its frames aren't: up to a sample a seam.
      expect(Math.abs(b.length - a.length)).toBeLessThanOrEqual(6);
      expect(a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] ?? v))), 0)).toBeLessThan(
        0.1,
      );

      // The first clip taken out: every other segment is used again (#890).
      const rest = clips.slice(1);
      const bare = { fps, cache: true };
      await go("all", clips, { ...bare, inserts: [insert(clips)] });
      expect(await go("rest", rest, { ...bare, inserts: [insert(rest)] })).toContain(
        "6 of 6 segments reused",
      );
    }, 180_000);
  }
});
