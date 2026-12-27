import { isSkinRgb, SKIN_MIN } from "@mockingbird/grade/colour";
import { type Footage, footage, footageWords, shape } from "@mockingbird/grade/footage";
import type { V3 } from "@mockingbird/grade/inputs";
import { compare } from "@mockingbird/grade/metrics";
import { spawn } from "@mockingbird/motion/children";
import { SQUARE } from "./probe.ts";
import { samples } from "./samples.ts";
import { SCOPE_IMAGES, scopeImages } from "./scope-images.ts";
import { comparison, detail, pct } from "./scope-words.ts";
import { seekable } from "./stream.ts";

/** The skin-tone line on a vectorscope, in degrees from +Cb toward +Cr. */
const SKIN_LINE = 123;

export type Scopes = {
  frames: number;
  /** Mean luma, 0-1 of the legal range. */
  luma: number;
  /** 5th and 95th percentile luma. */
  low: number;
  high: number;
  /** Shares of pixels in each third of the range, and at its ends. */
  shadows: number;
  mids: number;
  highlights: number;
  crushed: number;
  clipped: number;
  /** Mean chroma, 0-1. */
  saturation: number;
  /** Share of pixels on the skin locus (`isSkinRgb`), and their mean hue's distance from the skin-tone line (+ toward yellow, - toward red). */
  skin: number;
  skinOffset: number | undefined;
  /** Log or Rec.709, from the picture's shape (#577). */
  footage: Footage;
};

/** Measures `pixels`, frames of YUV 4:4:4 planes at `width`x`height`. */
export function measure(pixels: Uint8Array, width: number, height: number): Scopes {
  const plane = width * height;
  const frames = Math.floor(pixels.length / (plane * 3));
  const lumas = new Uint32Array(256);
  let chroma = 0;
  let skin = 0;
  let skinAngle = 0;
  let purity = 0;
  for (let f = 0; f < frames; f++) {
    const y0 = f * plane * 3;
    for (let i = 0; i < plane; i++) {
      const y = pixels[y0 + i] as number;
      const u = (pixels[y0 + plane + i] as number) - 128;
      const v = (pixels[y0 + plane * 2 + i] as number) - 128;
      lumas[y] = (lumas[y] as number) + 1;
      const sat = Math.min(1, Math.hypot(u, v) / 112);
      chroma += sat;
      // Back to display RGB, taking the YUV as BT.709 video range, for `isSkinRgb`.
      const [l, pb, pr] = [(y - 16) / 219, u / 224, v / 224];
      const rgb: V3 = [l + 1.5748 * pr, l - 0.1873 * pb - 0.4681 * pr, l + 1.8556 * pb];
      const top = Math.max(...rgb);
      if (top > 1e-6) purity += 1 - Math.max(0, Math.min(...rgb)) / top;
      if (isSkinRgb(rgb)) {
        skin++;
        skinAngle += (Math.atan2(v, u) * 180) / Math.PI - SKIN_LINE;
      }
    }
  }
  const total = frames * plane || 1;
  const share = (lo: number, hi: number) => {
    let n = 0;
    for (let y = lo; y <= hi; y++) n += lumas[y] as number;
    return n / total;
  };
  const percentile = (p: number) => {
    let seen = 0;
    for (let y = 0; y < 256; y++) {
      seen += lumas[y] as number;
      if (seen >= p * total) return Math.max(0, Math.min(1, (y - 16) / 219));
    }
    return 1;
  };
  let sum = 0;
  for (let y = 0; y < 256; y++)
    sum += (lumas[y] as number) * Math.max(0, Math.min(1, (y - 16) / 219));
  // Thirds of the legal range, 16-235.
  const third = (k: number) => Math.round(16 + (219 * k) / 3);
  return {
    frames,
    luma: sum / total,
    low: percentile(0.05),
    high: percentile(0.95),
    shadows: share(0, third(1) - 1),
    mids: share(third(1), third(2) - 1),
    highlights: share(third(2), 255),
    crushed: share(0, 17),
    clipped: share(234, 255),
    saturation: chroma / total,
    skin: skin / total,
    skinOffset: skin ? skinAngle / skin : undefined,
    footage: footage(shape(percentile(0.01), percentile(0.5), percentile(0.99), purity / total)),
  };
}

/**
 * `s` as the tool's answer, each number with its unit. With `targets`, each
 * also gets what a graded talking head usually shows (#349): most footage
 * isn't one, so the targets are asked for, not assumed.
 */
export function report(s: Scopes, where: string, targets = false): string {
  const aim = (text: string) => (targets ? ` (aim: ${text})` : "");
  const skin =
    s.skinOffset === undefined || s.skin < SKIN_MIN
      ? "skin: too little in frame to judge"
      : `skin: ${pct(s.skin)} of the picture, its hue ${Math.abs(s.skinOffset).toFixed(1)}° ${s.skinOffset >= 0 ? "toward yellow" : "toward red"} of the skin-tone line${aim("from 5° toward red to 9° toward yellow, where finished films leave it")}`;
  return [
    `${where}: ${s.frames} frames`,
    `luma (0-1 of the legal range): mean ${s.luma.toFixed(2)}, 5th to 95th percentile ${s.low.toFixed(2)} to ${s.high.toFixed(2)}${aim("mean 0.40 to 0.60 for a talking head, a film scene 0.26 to 0.47; 95th above 0.55")}`,
    `histogram (share of pixels): shadows ${pct(s.shadows)}, mids ${pct(s.mids)}, highlights ${pct(s.highlights)}`,
    `crushed blacks ${pct(s.crushed)}, clipped whites ${pct(s.clipped)} of pixels${aim("each under 1%")}`,
    `saturation (0-1): mean ${s.saturation.toFixed(2)}${aim("0.07 to 0.22 in finished films; under 0.06 looks washed out, over 0.25 pushed")}`,
    skin,
    footageWords(s.footage),
  ].join("\n");
}

/**
 * Frames from `path` over `from`-`to` (one every `every` seconds, at most
 * 60), measured; `targets` adds a talking head's. `size` is the video's, `WxH`. `sdr` brings an HDR
 * source to SDR first, so it's measured as render will show it.
 */
export async function scopes(
  path: string,
  size: string,
  {
    from = 0,
    to,
    every = 1,
    sdr,
    targets = false,
  }: { from?: number; to: number; every?: number; sdr?: string; targets?: boolean },
): Promise<string> {
  const span = Math.max(0.04, to - from);
  // No longer than the stretch: `fps` gives no frame of one shorter than its step.
  const step = Math.min(span, Math.max(every, span / 60));
  const [w = 1, h = 1] = size.split("x").map(Number);
  const width = 320;
  const height = Math.max(2, Math.round((width * h) / w / 2) * 2);
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", String(from), "-t", String(span)],
      ...[
        "-i",
        await seekable(path),
        "-an",
        "-vf",
        `fps=1/${step},${sdr ? `${sdr},` : ""}scale=${width}:${height}:out_range=tv,format=yuv444p`,
      ],
      ...["-f", "rawvideo", "-pix_fmt", "yuv444p", "-"],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [bytes, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`ffmpeg couldn't read ${path}: ${why.trim()}`);
  const s = measure(new Uint8Array(bytes), width, height);
  if (!s.frames) throw new Error(`No frames in ${path} between ${from} s and ${to} s.`);
  return report(s, `${path} ${from.toFixed(2)}-${to.toFixed(2)} s`, targets);
}

export type Extras = {
  from: number;
  to: number;
  every: number;
  /** The grade's filters alone, and with an HDR source's tone map first. */
  grade?: string;
  /** The grade reads a camera's log. */
  asLog?: boolean;
  sdr?: string;
  detail?: boolean;
  reference?: { path: string; from?: number; to?: number };
  images?: boolean;
  /** The thread's folder, which the pictures go in. */
  thread?: string;
};

/** What `detail`, `reference` and `images` add to the report, a block each. */
export async function extras(path: string, o: Extras): Promise<string[]> {
  const span = Math.max(0.04, o.to - o.from);
  const step = Math.min(span, Math.max(o.every, span / 60));
  const out: string[] = [];
  if (o.detail || o.reference) {
    const frames = Math.max(1, Math.round(span / step));
    const { from, to, asLog } = o;
    const clip = await samples(path, { from, to, frames, filter: o.grade, asLog });
    if (o.detail) out.push(detail(clip));
    if (o.reference) {
      const { path: ref, from = 0, to } = o.reference;
      const where = `${ref}${from || to !== undefined ? ` from ${from} s${to === undefined ? "" : ` to ${to} s`}` : ""}`;
      out.push(comparison(compare(clip, await samples(ref, { from, to })), where));
    }
  }
  if (o.images) {
    const files = await scopeImages(path, {
      from: o.from,
      to: o.to,
      step,
      sdr: o.sdr,
      thread: o.thread,
    });
    out.push(
      `scope pictures, averaged over the frames measured:\n${files.map((f, i) => `${SCOPE_IMAGES[i]}: ${f}`).join("\n")}`,
    );
  }
  return out;
}

/**
 * What `scopes` reads the picture through, `grade` alone and `sdr` with an
 * HDR source's tone map (`toSdr`) first: with a grade, square pixels before
 * it, in render's order, so finishing sized for the picture's width (grain,
 * bloom, halation) is measured at the size render gives it (#574).
 */
export function scopeFilters(toSdr?: string, grade?: string): { grade?: string; sdr?: string } {
  const squared = grade && `${SQUARE},${grade}`;
  return { grade: squared, sdr: [toSdr, squared].filter(Boolean).join(",") || undefined };
}
