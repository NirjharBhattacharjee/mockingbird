/**
 * `bun run bench:colour` (#578, docs/COLOUR_BENCH.md): how well the colour
 * tools work, in numbers.
 *
 * A. Auto-balance on color-grade-ai's synthetic defect scenes
 *    (`packages/grade/test/scenes.ts`): the share of each defect's error
 *    removed, per scene, the mean and the worst. `balance.test.ts` puts a
 *    floor on the same scores.
 * B. The reference match on pairs, each clip rendered through the grade the
 *    match returns (the real filter, ending in 8-bit 4:2:0) and scored on
 *    distance to the reference (sliced W2 in JNDs), banding (starved 8-bit
 *    luma levels in the clip's smooth dark areas) and chroma lost (the share
 *    of the clip's vivid colour gone). The footage isn't in the repo: a pair
 *    whose files aren't in `MOCKINGBIRD_BENCH_COLOUR` (default
 *    `~/.cache/mockingbird-bench/colour`) is skipped, saying so.
 */
// bench/ isn't a workspace, so the packages are imported by path.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { matchFiles, type Source } from "../apps/daemon/src/colour/match.ts";
import { LOOKS, userLuts } from "../apps/daemon/src/guide.ts";
import { probe } from "../apps/daemon/src/inspect/probe.ts";
import { samples } from "../apps/daemon/src/inspect/samples.ts";
import { graded } from "../packages/grade/src/bake.ts";
import { fromLch, SKIN_MIN } from "../packages/grade/src/colour.ts";
import {
  GRADE_DEFAULTS,
  type Grade,
  type MatchResult,
  type Samples,
} from "../packages/grade/src/index.ts";
import type { V3 } from "../packages/grade/src/inputs.ts";
import { readRegions, regionsOf } from "../packages/grade/src/match-region.ts";
import { banding, chromaLost, compare } from "../packages/grade/src/metrics.ts";
import { scoreScenes } from "../packages/grade/test/scenes.ts";

const home = mkdtempSync(join(tmpdir(), "mb-bench-colour-"));
// The match saves its LUT to the library: never the user's own.
process.env.MOCKINGBIRD_HOME = home;
const CACHE =
  process.env.MOCKINGBIRD_BENCH_COLOUR ?? join(homedir(), ".cache", "mockingbird-bench", "colour");
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const f = (v: number, d = 1) => v.toFixed(d);
const band = (v: number) => (Number.isNaN(v) ? "n/a" : pct(v));

// ── A. Auto-balance on the synthetic scenes ──
console.log("A. Auto-balance, synthetic scenes (share of the defect's error removed)\n");
console.log("| Scene | Error before | After | Removed | ΔE2000 to the clean scene |");
console.log("|---|---|---|---|---|");
const scores = scoreScenes();
for (const s of scores)
  console.log(
    `| ${s.name.replaceAll("_", " ")} | ${f(s.result.before.total, 3)} | ${f(s.result.after.total, 3)} | ${pct(s.removed)} | ${f(s.de00Before)} → ${f(s.de00After)} |`,
  );
const shares = scores.map((s) => s.removed);
console.log(
  `\nMean ${pct(shares.reduce((a, b) => a + b) / shares.length)}, worst ${pct(Math.min(...shares))}.\n`,
);

// ── B. The reference match ──
const ffmpeg = (args: string[]) => {
  const r = Bun.spawnSync(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", ...args]);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};

/** `count` frames spread over `src`, through `vf`, as raw bytes; the picture's size. */
async function raw(src: Source, vf: string, count: number) {
  const info = await probe(src.path);
  const [w = 0, h = 0] = info.size.split("x").map(Number);
  const from = src.from ?? 0;
  const span = Math.min(src.to ?? info.seconds, info.seconds) - from;
  const p = Bun.spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", String(from), "-t", String(span)],
      ...["-i", src.path, "-an", "-vf", `fps=${count / span},${vf}`, "-frames:v", String(count)],
      ...["-f", "rawvideo", "-"],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const bytes = await new Response(p.stdout).arrayBuffer();
  if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text());
  return { bytes, w, h };
}

/** Five frames of `src` at full size as 8-bit luma codes, through `filter` if given. */
async function luma(src: Source, filter?: string) {
  const { bytes, w, h } = await raw(src, [filter, "format=yuv420p"].filter(Boolean).join(","), 5);
  const size = w * h;
  const all = new Uint8Array(bytes);
  return Array.from({ length: Math.floor(all.length / (size * 1.5)) }, (_, k) => ({
    y: all.subarray(k * size * 1.5, k * size * 1.5 + size),
    w,
    h,
  }));
}

/** 30 frames of `src`, 320 wide, through `filter` if given, as `Samples`: no bars cut, so before and after line up. */
async function colours(src: Source, filter?: string): Promise<Samples> {
  const { w, h } = await probe(src.path).then((i) => {
    const [a = 1, b = 1] = i.size.split("x").map(Number);
    return { w: a, h: b };
  });
  const height = Math.round((320 * h) / w / 2) * 2;
  const vf = [filter, `scale=320:${height}:in_color_matrix=bt709:flags=area`, "format=rgb48le"];
  const { bytes } = await raw(src, vf.filter(Boolean).join(","), 30);
  const words = new Uint16Array(bytes);
  return {
    rgb: Float32Array.from(words, (v) => v / 65535),
    width: 320,
    height,
    shots: Array(words.length / (320 * height * 3)).fill(0),
  };
}

/**
 * Banding before and after: `banding` on the clip's smooth dark pixels
 * (luma under 0.3 of the video range, no 4-neighbour more than 2 codes
 * away), read as codes before the grade and after it.
 */
async function bandsOf(clip: Source, filter: string): Promise<[number, number]> {
  const [before, after] = await Promise.all([luma(clip), luma(clip, filter)]);
  const [was, now]: [number[], number[]] = [[], []];
  before.forEach(({ y, w, h }, k) => {
    const out = after[k]?.y;
    if (!out) return;
    for (let r = 1; r < h - 1; r++)
      for (let c = 1; c < w - 1; c++) {
        const i = r * w + c;
        const v = y[i] as number;
        if (v > 16 + 0.3 * 219) continue;
        const near = [y[i - 1], y[i + 1], y[i - w], y[i + w]] as number[];
        if (near.some((n) => Math.abs(n - v) > 2)) continue;
        was.push(v);
        now.push(out[i] as number);
      }
  });
  return [banding(was), banding(now)];
}

/** Skin as read, its pixels from `kinds` (the clip before the grade, so after it they're the same ones). */
const skinOf = (s: Samples, kinds = regionsOf(s.rgb)) => {
  const skin = readRegions(s.rgb, kinds).skin;
  return skin && skin.share >= SKIN_MIN ? fromLch([0, skin.C, skin.hue]) : undefined;
};

/** The mean skin colour's distance (a and b, not lightness) to the reference's, before and after, in JNDs (ΔE_OK 0.02). */
function skinGap(ref: V3 | undefined, [was, now]: (V3 | undefined)[]): string {
  if (!(ref && was && now)) return "n/a";
  const d = (c: V3) => Math.hypot(...c.map((v, k) => v - (ref[k] as number))) / 0.02;
  return `${f(d(was))} → ${f(d(now))}`;
}

type Pair = { name: string; reference: Source; clip: Source };
const TOS = { path: join(CACHE, "tos-720p.mov"), from: 172, to: 182 };
const NASA = { path: join(CACHE, "nasa-fuhrmann.webm"), from: 30, to: 40 };
const BARS = { path: join(import.meta.dir, "fixtures", "clip.mp4") };
const teal = join(home, "teal-orange.mp4");
ffmpeg([
  ...["-i", BARS.path, "-an", "-c:v", "libx264", "-crf", "12", "-vf"],
  graded({ ...GRADE_DEFAULTS, look: "teal-orange", lookMix: 1 } as Grade, LOOKS),
  teal,
]);
const pairs: Pair[] = [
  { name: "bars to a teal-orange copy", reference: { path: teal }, clip: BARS },
  { name: "bars to Tears of Steel", reference: TOS, clip: BARS },
  { name: "NASA interview to Tears of Steel", reference: TOS, clip: NASA },
];

console.log("B. Reference match, the clip rendered through the match's grade\n");
console.log(
  "| Pair | Distance (JND) | Tone | Colour | Skin colour | Banding | Chroma lost | Time |",
);
console.log("|---|---|---|---|---|---|---|---|");
const skipped: string[] = [];
for (const p of pairs) {
  const missing = [p.reference, p.clip].map((s) => s.path).filter((path) => !existsSync(path));
  if (missing.length) {
    skipped.push(`${p.name}: no ${missing.join(" or ")}`);
    continue;
  }
  const t = performance.now();
  const r: MatchResult = await matchFiles({ reference: p.reference, clip: p.clip });
  const seconds = (performance.now() - t) / 1000;
  const filter = graded({ ...GRADE_DEFAULTS, ...r.grade } as Grade, LOOKS, {
    luts: userLuts(),
  });
  const [ref, before, after] = await Promise.all([
    samples(p.reference.path, { ...p.reference, frames: 60 }),
    colours(p.clip),
    colours(p.clip, filter),
  ]);
  const [bandBefore, bandAfter] = await bandsOf(p.clip, filter);
  const [was, now] = [compare(before, ref), compare(after, ref)];
  const kinds = regionsOf(before.rgb);
  const skin = skinGap(skinOf(ref), [skinOf(before, kinds), skinOf(after, kinds)]);
  console.log(
    `| ${p.name} | ${f(was.sw)} → ${f(now.sw)} | ${f(was.swTone)} → ${f(now.swTone)} | ${f(was.swColour)} → ${f(now.swColour)} | ${skin} | ${band(bandBefore)} → ${band(bandAfter)} | ${pct(chromaLost(before.rgb, after.rgb))} | ${f(seconds)} s |`,
  );
}
for (const s of skipped) console.log(`\nSkipped ${s}.`);
rmSync(home, { recursive: true, force: true });
