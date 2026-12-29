/** What a saved grade does to a clip, by the maths of the checkout that made it: another's marks and settings can be new to this one. */
import { join, resolve } from "node:path";
import { probe, SQUARE } from "../../apps/daemon/src/inspect/probe.ts";
import type { V3 } from "../../packages/grade/src/inputs.ts";
import { quantiles } from "../../packages/grade/src/stats.ts";
import { ffmpeg } from "../blind/versions.ts";
import { type Fault, planted } from "./fault.ts";

type Effect = { name: string; mask?: { shape?: string }; [k: string]: unknown };
type Grade = Record<string, unknown> & { input: string };
type Checked = { ok: true; grade: Grade } | { ok: false; error: string };
/** What's used of a checkout. */
export type Engine = {
  checkGrade: (raw: unknown) => Checked;
  defaults: Grade;
  gradePixel: (c: V3, g: Grade) => V3;
  saidOf: (g: Grade) => { film: string; strength: number; light?: unknown } | undefined;
  moods: Record<string, { warm: number }>;
  pictureSteps: (e: Effect[], from: string, to: string, ctx: object, tag: string) => string[];
};

export async function engineAt(checkout: string): Promise<Engine> {
  const from = (file: string) => import(join(resolve(checkout), file));
  const [index, bake, film, aims, filters] = await Promise.all([
    from("packages/grade/src/index.ts"),
    from("packages/grade/src/bake.ts"),
    from("packages/grade/src/film.ts"),
    from("packages/grade/src/film-aims.ts"),
    from("apps/daemon/src/effects/filters.ts"),
  ]);
  return {
    ...{ checkGrade: index.checkGrade, defaults: index.GRADE_DEFAULTS },
    ...{ gradePixel: bake.gradePixel, saidOf: film.saidOf, moods: aims.MOODS },
    pictureSteps: filters.pictureSteps,
  };
}

/** What's saved on a clip that its engine can't use, as a render would find too: the agent's doing, not the test's. */
export class Broken extends Error {}

/** The settings that change a grey's colour as a camera's balance does, and `rolloff`, which bends them. The film's tint of shadows and highlights isn't one: it's its look. */
const BALANCE =
  /^(input|exposure|temperature|tint|rolloff|(lift|gamma|gain|offset)[RGBM]|cdl\w+|curve[RGB])$/;
/**
 * Display greys that stay in the middle tones: the biggest cast puts their
 * brightest channel at 0.63, under the 0.65 where a grade's `rolloff` starts to
 * fade its balance. Only a clip made too bright takes them over it, and a cast
 * isn't what that's scored on.
 */
const GREYS = [0.25, 0.35, 0.45];
const tints = (e: Effect) => ["grade", "color", "lut"].includes(e.name);

export type Cast = { warm: number; green: number };
/**
 * What's left of `fault`'s cast in a grey after `effects`, in stops. Warmth a
 * film leaves in on purpose isn't counted. `other` when something this can't
 * read colours the picture as well: a `color`, a `lut`, a grade's own look or
 * library LUT, or anything on a part of the picture.
 */
export function castLeft(e: Engine, effects: Effect[], fault: Fault): Cast & { other: boolean } {
  let lean = 0;
  let greys = GREYS.map((v) => planted([v, v, v], fault));
  let other = effects.some((x) => tints(x) && (x.name !== "grade" || x.mask));
  for (const { name: _, ...raw } of effects.filter((x) => x.name === "grade" && !x.mask)) {
    const c = e.checkGrade(raw);
    if (!c.ok) throw new Broken(c.error);
    const { look, lookMix, lut, lutMix } = c.grade;
    if ((look && lookMix) || (lut && lutMix)) other = true;
    const said = e.saidOf(c.grade);
    if (said && said.light !== "keep") lean += (e.moods[said.film]?.warm ?? 0) * said.strength;
    const some = Object.entries(c.grade).filter(([k]) => BALANCE.test(k));
    const g = { ...e.defaults, ...Object.fromEntries(some) };
    greys = greys.map((v) => e.gradePixel(v, g));
  }
  const sum: Cast = { warm: 0, green: 0 };
  for (const c of greys) {
    const [r, g, b] = c.map((v) => 2.4 * Math.log2(Math.max(1e-3, v))) as V3;
    sum.warm += (r - b) / greys.length;
    sum.green += (g - (r + b) / 2) / greys.length;
  }
  const [least, most] = [Math.min(0, lean), Math.max(0, lean)];
  return {
    warm: sum.warm - Math.min(most, Math.max(least, sum.warm)),
    green: sum.green,
    other,
  };
}

/**
 * `e`'s filters for `effects`, its LUT library the one in `home`. An engine
 * reads where its home is each time it builds a filter and nothing here waits,
 * so no other picture sees the change.
 */
function stepsIn(home: string, e: Engine, ...given: Parameters<Engine["pictureSteps"]>) {
  const was = process.env.MOCKINGBIRD_HOME;
  process.env.MOCKINGBIRD_HOME = home;
  try {
    return e.pictureSteps(...given);
  } catch (error) {
    throw new Broken(error instanceof Error ? error.message : String(error));
  } finally {
    if (was === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = was;
  }
}

/** `clip`'s middle frame with what colours it in `effects`, whole, in `w`x`h` with mid-grey round it. `home` is the engine's that made them. */
export async function finished(
  e: Engine,
  clip: string,
  effects: Effect[],
  w: number,
  h: number,
  home: string,
) {
  const { seconds, size } = await probe(clip);
  const [cw = 1, ch = 1] = size.split("x").map(Number);
  const k = Math.min(w / cw, h / ch);
  const [pw, ph] = [cw, ch].map((v) => 2 * Math.round((v * k) / 2)) as [number, number];
  const some = effects.filter((x) => tints(x) && x.mask?.shape !== "subject");
  const to = { width: pw, height: ph, fps: 30, length: seconds };
  const through = (list: Effect[]) => {
    const graph = [
      `[0:v]${SQUARE},scale=${pw}:${ph}:flags=area[a]`,
      ...stepsIn(home, e, list, "[a]", "[b]", to, "s"),
      `[b]scale=in_color_matrix=bt709,format=rgb24,pad=${w}:${h}:-1:-1:0x7c7c7c[c]`,
    ].join(";");
    return ffmpeg([
      ...["-ss", String(seconds / 2), "-i", clip, "-filter_complex", graph, "-map", "[c]"],
      ...["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    ]);
  };
  const rgb = await through(some).catch(async (error) => {
    if (!some.length) throw error;
    // With the clip read well without them, it's the effects that can't be used: a LUT file that isn't there, say.
    await through([]);
    throw new Broken(error instanceof Error ? error.message : String(error));
  });
  const at = { x: (w - pw) >> 1, y: (h - ph) >> 1, w: pw, h: ph };
  return { rgb, at };
}

/** The picture's median light in stops, its padding left out. */
export function medianStops(p: Awaited<ReturnType<typeof finished>>, w: number): number {
  const { x, y, w: pw, h: ph } = p.at;
  const luma = new Float64Array(pw * ph);
  for (let j = 0; j < ph; j++)
    for (let i = 0; i < pw; i++) {
      const o = ((y + j) * w + x + i) * 3;
      const [r, g, b] = [p.rgb[o], p.rgb[o + 1], p.rgb[o + 2]] as unknown as V3;
      luma[j * pw + i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  const [mid = 0] = quantiles(luma, [0.5]);
  return 2.4 * Math.log2(Math.max(1, mid) / 255);
}
