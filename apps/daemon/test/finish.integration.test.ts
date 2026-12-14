import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { mcpTools } from "../src/mcp/tools.ts";

const W = 960;
const H = 540;

/** Film finishing (docs/COLOUR.md §7), measured on the frames ffmpeg makes. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("finishing (integration)", () => {
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return made.stdout;
  };
  /** The picture `src` makes through the grade's own filter (identity colour, `g`'s finishing), 16-bit RGB. */
  const through = (src: string, g: Partial<Grade>, frames = 1) => {
    const filter = graded({ ...GRADE_DEFAULTS, ...g }, undefined, { width: W, tag: "t" });
    const raw = ffmpeg(
      ...["-f", "lavfi", "-i", `${src},format=yuv444p`, "-frames:v", String(frames)],
      ...["-vf", `${filter},scale=out_color_matrix=bt709,format=rgb48le`],
      ...["-f", "rawvideo", "-"],
    );
    return new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  };
  const base = `color=c=0x808080:s=${W}x${H}:r=25:d=1`;
  /** Mean and standard deviation of channel `c` over a rectangle, 0-1. */
  const stats = (px: Uint16Array, [x0, y0, x1, y1]: number[], c = 1) => {
    const v: number[] = [];
    for (let y = y0 as number; y < (y1 as number); y++)
      for (let x = x0 as number; x < (x1 as number); x++)
        v.push((px[(y * W + x) * 3 + c] as number) / 65535);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return { mean, std: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
  };

  test("grain is strongest in the mids: at least twice the deviation of the darks and lights", () => {
    const bands = `${base},drawbox=x=0:y=0:w=320:h=${H}:c=0x0d0d0d:t=fill,drawbox=x=640:y=0:w=320:h=${H}:c=0xf2f2f2:t=fill`;
    const rows: string[] = [];
    for (const grain of [0.2, 0.6]) {
      const px = through(bands, { grain });
      const [dark, mid, light] = [
        stats(px, [20, 20, 300, 520]).std,
        stats(px, [340, 20, 620, 520]).std,
        stats(px, [660, 20, 940, 520]).std,
      ];
      rows.push(
        `grain ${grain}: 0.05 ${dark.toFixed(4)}  0.5 ${mid.toFixed(4)}  0.95 ${light.toFixed(4)}`,
      );
      expect(mid).toBeGreaterThanOrEqual(2 * dark);
      expect(mid).toBeGreaterThanOrEqual(2 * light);
      // Amount 1 is a deviation of 0.1 at mid grey.
      expect(mid).toBeGreaterThan(grain * 0.1 * 0.8);
      expect(mid).toBeLessThan(grain * 0.1 * 1.2);
    }
    console.log(rows.join("\n"));
    // No grain, no deviation; luma-only grain is the same in all three channels.
    expect(stats(through(bands, {}), [340, 20, 620, 520]).std).toBeLessThan(0.0005);
    const luma = through(bands, { grain: 0.5, grainColor: 0 });
    for (const c of [0, 2])
      expect(stats(luma, [340, 20, 620, 520], c).std).toBeCloseTo(
        stats(luma, [340, 20, 620, 520], 1).std,
        3,
      );
  }, 60_000);

  test("halation reddens round a bright patch and nowhere else", () => {
    const patch = `${base},drawbox=x=440:y=220:w=80:h=100:c=white:t=fill`;
    const plain = through(patch, {});
    const lit = through(patch, { halation: 0.6 });
    const red = (px: Uint16Array, r: number[]) => stats(px, r, 0).mean - stats(px, r, 2).mean;
    const ring = [525, 240, 560, 300];
    const far = [20, 20, 200, 200];
    console.log(
      `halation: red minus blue beside the patch ${red(plain, ring).toFixed(4)} -> ${red(lit, ring).toFixed(4)}, far ${red(plain, far).toFixed(4)} -> ${red(lit, far).toFixed(4)}`,
    );
    expect(red(lit, ring) - red(plain, ring)).toBeGreaterThan(0.03);
    // Far from the patch, nothing moved.
    expect(red(lit, far)).toBeCloseTo(red(plain, far), 3);
    // The glow is red: green rose less, blue not at all (to the 8-bit chroma it goes through).
    expect(stats(lit, ring, 1).mean - stats(plain, ring, 1).mean).toBeLessThan(
      stats(lit, ring, 0).mean - stats(plain, ring, 0).mean,
    );
    expect(stats(lit, ring, 2).mean).toBeCloseTo(stats(plain, ring, 2).mean, 2);
  }, 60_000);

  test("a vignette darkens the corners by the amount asked, in light", () => {
    const flat = `color=c=0x808080:s=${W}x${H}:r=25:d=1`;
    const plain = through(flat, {});
    const corner = [0, 0, 6, 6];
    const centre = [W / 2 - 40, H / 2 - 40, W / 2 + 40, H / 2 + 40];
    const rows: string[] = [];
    for (const vignette of [-0.3, -0.6, -0.9]) {
      const v = through(flat, { vignette });
      const ratio = stats(v, corner).mean / stats(plain, corner).mean;
      // A gain of (1 + amount) in light is that to the 1/2.4 on the signal.
      const want = (1 + vignette) ** (1 / 2.4);
      rows.push(
        `vignette ${vignette}: corner ${ratio.toFixed(3)} of the original (asked ${want.toFixed(3)})`,
      );
      expect(Math.abs(ratio - want)).toBeLessThan(0.03);
      expect(stats(v, centre).mean).toBeCloseTo(stats(plain, centre).mean, 3);
    }
    console.log(rows.join("\n"));
    // Above 0 it lightens.
    expect(stats(through(flat, { vignette: 0.5 }), corner).mean).toBeGreaterThan(
      stats(plain, corner).mean,
    );
  }, 60_000);

  test("two renders of a project with every effect are the same frames, and two clips share no label", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-finish-"));
    try {
      const src = join(dir, "src.mp4");
      ffmpeg(
        ...["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=3"],
        ...["-f", "lavfi", "-i", "sine=duration=3", "-pix_fmt", "yuv420p", "-shortest", src],
      );
      const finish = {
        halation: 0.5,
        bloom: 0.4,
        diffusion: 0.4,
        vignette: -0.4,
        grain: 0.4,
        sharpen: 0.5,
      };
      const render = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "render") as {
        run: (a: Record<string, unknown>) => Promise<string>;
      };
      const make = async (out: string, effects: unknown[]) => {
        await render.run({
          path: src,
          // Two clips, each with the finishing: their labels must not meet.
          clips: [
            { from: 0, to: 1, effects },
            { from: 1.5, to: 2.5, effects },
          ],
          out,
        });
        const md5 = ffmpeg(...["-i", out, "-map", "0:v", "-f", "md5", "-"]).toString();
        return createHash("sha256").update(md5).digest("hex");
      };
      const grade = [{ name: "grade", ...finish }];
      const [a, b] = [await make(join(dir, "a.mp4"), grade), await make(join(dir, "b.mp4"), grade)];
      expect(a).toBe(b);
      // A masked grade takes the whole chain through its mask.
      const masked = [
        { name: "grade", ...finish, mask: { shape: "ellipse", x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      ];
      const m1 = await make(join(dir, "m1.mp4"), masked);
      expect(m1).toBe(await make(join(dir, "m2.mp4"), masked));
      expect(m1).not.toBe(a);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});
