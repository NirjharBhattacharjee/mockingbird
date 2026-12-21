/**
 * `scopes` (#197): what a colourist reads off the scopes, as numbers, since
 * the agent can't see the picture well enough to grade by eye. Frames are
 * sampled, scaled down and read as YUV 4:4:4. `detail` and `comparison`
 * read the picture in Oklab (#564).
 */
import type { Metrics, Samples, Zone } from "@mockingbird/grade";
import { displayToOklab, isSkinRgb, SKIN_MIN, toLch } from "@mockingbird/grade/colour";
import { type Footage, footage, footageWords, shape } from "@mockingbird/grade/footage";
import type { V3 } from "@mockingbird/grade/inputs";
import { compare, read } from "@mockingbird/grade/metrics";
import { quantiles } from "@mockingbird/grade/stats";
import { spawn } from "@mockingbird/motion/children";
import { samples } from "./samples.ts";
import { SCOPE_IMAGES, scopeImages } from "./scope-images.ts";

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

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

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
      : `skin: ${pct(s.skin)} of the picture, its hue ${Math.abs(s.skinOffset).toFixed(1)}° ${s.skinOffset >= 0 ? "toward yellow" : "toward red"} of the skin-tone line${aim("within 5°")}`;
  return [
    `${where}: ${s.frames} frames`,
    `luma (0-1 of the legal range): mean ${s.luma.toFixed(2)}, 5th to 95th percentile ${s.low.toFixed(2)} to ${s.high.toFixed(2)}${aim("mean 0.40 to 0.60 for a talking head, 95th above 0.75")}`,
    `histogram (share of pixels): shadows ${pct(s.shadows)}, mids ${pct(s.mids)}, highlights ${pct(s.highlights)}`,
    `crushed blacks ${pct(s.crushed)}, clipped whites ${pct(s.clipped)} of pixels${aim("each under 1%")}`,
    `saturation (0-1): mean ${s.saturation.toFixed(2)}${aim("about 0.15 to 0.35; under 0.08 looks washed out")}`,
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
  const step = Math.max(every, span / 60);
  const [w = 1, h = 1, width = 320] = [...size.split("x").map(Number), 320];
  const height = Math.max(2, Math.round((width * h) / w / 2) * 2);
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", String(from), "-t", String(span)],
      ...[
        "-i",
        path,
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

const signed = (n: number, digits = 3) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(digits)}`;

/** Where a tint leans: the channel furthest from the other two's mean, or neutral within 0.005. */
function lean(rgb: number[]): string {
  const sum = rgb.reduce((x, y) => x + y, 0);
  const offs = rgb.map((v) => v - (sum - v) / 2);
  const i = offs.reduce((k, v, j) => (Math.abs(v) > Math.abs(offs[k] as number) ? j : k), 0);
  const off = offs[i] as number;
  if (Math.abs(off) < 0.005) return "neutral";
  return off > 0
    ? (["red", "green", "blue"][i] as string)
    : (["cyan", "magenta", "yellow"][i] as string);
}

/** Named hues in OkLCh, to say which way a hue turned. */
const HUES: [string, number][] = [
  ["red", 29],
  ["orange", 60],
  ["yellow", 110],
  ["green", 142],
  ["cyan", 195],
  ["blue", 264],
  ["purple", 305],
  ["magenta", 330],
];

/** The named hue a hue at `h` meets first turning the way `dh` turns. */
export function toward(h: number, dh: number): string {
  const ahead = (to: number) => (((dh >= 0 ? to - h : h - to) % 360) + 360) % 360;
  const best = HUES.filter(([, at]) => ahead(at) > 1).sort((x, y) => ahead(x[1]) - ahead(y[1]));
  return (best[0] as [string, number])[0];
}

/**
 * `s` in more detail (`detail: true`): each RGB channel's 1st and 99th
 * percentile and where the blacks and whites lean, each zone's mean in
 * Oklab, and twelve 30° hue sectors of OkLCh with their mean chroma.
 */
export function detail(s: Samples): string {
  const n = Math.floor(s.rgb.length / 3);
  const ends = [0, 1, 2].map((c) =>
    quantiles(
      Float32Array.from({ length: n }, (_, i) => s.rgb[i * 3 + c] as number),
      [0.01, 0.99],
    ),
  );
  const [lows, highs] = [ends.map((e) => e[0] as number), ends.map((e) => e[1] as number)];
  const sectors = Array.from({ length: 12 }, () => [0, 0]);
  let coloured = 0;
  for (let i = 0; i < n; i++) {
    const [, C, h] = toLch(
      displayToOklab([
        s.rgb[i * 3] as number,
        s.rgb[i * 3 + 1] as number,
        s.rgb[i * 3 + 2] as number,
      ]),
    );
    // Under 0.01 chroma a pixel is grey, and its hue is noise.
    if (C < 0.01) continue;
    const k = sectors[Math.floor(h / 30) % 12] as number[];
    [k[0], k[1]] = [(k[0] as number) + 1, (k[1] as number) + C];
    coloured++;
  }
  const r = read(s);
  const zone = (z: Zone) => {
    const { L, a, b, share } = r.zones[z];
    return `${z} L ${L.toFixed(3)} a ${signed(a)} b ${signed(b)} (${pct(share)})`;
  };
  const rgb = (v: number[]) => v.map((x) => x.toFixed(3)).join("/");
  return [
    `RGB 1st percentile (R/G/B, 0-1): ${rgb(lows)}, blacks lean ${lean(lows)}; 99th: ${rgb(highs)}, whites lean ${lean(highs)}`,
    `Oklab L (0-1): black ${r.black.toFixed(3)}, median ${r.median.toFixed(3)}, white ${r.white.toFixed(3)}, contrast (25th to 75th) ${r.contrast.toFixed(3)}; colourfulness ${r.colourfulness.toFixed(3)}`,
    `zones (mean Oklab, share of the picture): ${(["shadows", "mids", "highlights"] as Zone[]).map(zone).join("; ")}`,
    `hue sectors (OkLCh hue from-to, share of coloured pixels, mean chroma; ${pct(coloured / (n || 1))} of pixels have colour): ${sectors
      .map(([count = 0, sum = 0], i) =>
        count
          ? `${i * 30}-${i * 30 + 30}° ${pct(count / coloured)} C ${(sum / count).toFixed(3)}`
          : "",
      )
      .filter(Boolean)
      .join(", ")}`,
  ].join("\n");
}

/** The clip's change against the reference in one zone, in words a colour wheel takes. */
function zoneWords(z: Zone, m: Metrics): string {
  const d = m.zones[z];
  const [ref, clip] = [m.reference.zones[z], m.clip.zones[z]];
  const words: string[] = [];
  const [, cr, hr] = toLch([ref.L, ref.a, ref.b]);
  const [, cc] = toLch([clip.L, clip.a, clip.b]);
  // A hue only means something with some chroma on both sides.
  if (Math.min(cr, cc) >= 0.02 && Math.abs(d.dh) >= 2)
    words.push(`hue ${Math.abs(d.dh).toFixed(0)}° toward ${toward(hr + d.dh, d.dh)}`);
  if (Math.abs(d.dc) >= 0.005)
    words.push(`${Math.abs(d.dc).toFixed(3)} ${d.dc > 0 ? "more" : "less"} chroma`);
  if (Math.abs(d.da) >= 0.002)
    words.push(
      `${Math.abs(d.da).toFixed(3)} ${d.da < 0 ? "greener" : "more magenta"} (a ${signed(d.da)})`,
    );
  if (Math.abs(d.db) >= 0.002)
    words.push(
      `${Math.abs(d.db).toFixed(3)} ${d.db > 0 ? "yellower" : "bluer"} (b ${signed(d.db)})`,
    );
  if (Math.abs(d.dl) >= 0.005)
    words.push(`${Math.abs(d.dl).toFixed(3)} ${d.dl > 0 ? "lighter" : "darker"}`);
  return `${z}: ${words.length ? words.join(", ") : "matched"}`;
}

/**
 * `m` (the clip against `where`, the reference) in words an agent acts on,
 * every difference the clip's minus the reference's, with the aims for "matched".
 */
export function comparison(m: Metrics, where: string): string {
  const [c, r] = [m.clip, m.reference];
  const tone = (name: string, k: "black" | "median" | "white" | "contrast") =>
    `${name} ${signed(c[k] - r[k])}`;
  const skin = m.skin
    ? `skin: hue ${Math.abs(m.skin.dh) < 0.1 ? "the same" : `${Math.abs(m.skin.dh).toFixed(1)}° toward ${toward((r.skin?.hue ?? 0) + m.skin.dh, m.skin.dh)}`}, chroma ×${m.skin.cRatio.toFixed(2)}, L ${signed(m.skin.dl)} against the reference's skin (aim: hue within 3°)`
    : `skin: ${c.skin ? "the reference has" : r.skin ? "the clip has" : "neither has"} too little to compare`;
  const lost = m.palette.unmatched.map((j) => {
    const p = r.palette[j] as Metrics["reference"]["palette"][number];
    return `#${j + 1} (L ${p.L.toFixed(2)} a ${signed(p.a, 2)} b ${signed(p.b, 2)}, ${pct(p.share)})`;
  });
  return [
    `against ${where} (each change is the clip's from the reference's):`,
    `distance in JNDs (ΔE_OK 0.02): ${m.sw.toFixed(1)} overall, ${m.swGrade.toFixed(1)} with content balanced (aim: under 2), ${m.swTone.toFixed(1)} in lightness, ${m.swColour.toFixed(1)} in colour`,
    `tone (Oklab L): ${[tone("blacks", "black"), tone("median", "median"), tone("whites", "white"), tone("contrast", "contrast")].join(", ")}; curve shape ${m.tone.curveDist.toFixed(3)} apart (aim: under 0.01), W1 ${m.tone.w1.toFixed(3)}, KS ${m.tone.ks.toFixed(2)}`,
    ...(["shadows", "mids", "highlights"] as Zone[]).map((z) => zoneWords(z, m)),
    skin,
    `palette: ${m.palette.emd.toFixed(1)} ΔE2000 apart${lost.length ? `; the reference's ${lost.join(", ")} ${lost.length > 1 ? "have" : "has"} no counterpart in the clip` : ""}`,
    `colourfulness: ${c.colourfulness.toFixed(3)} against ${r.colourfulness.toFixed(3)}`,
    ...(m.de00
      ? [
          `pixel by pixel ΔE2000: mean ${m.de00.mean.toFixed(2)}, 95th ${m.de00.p95.toFixed(2)}, max ${m.de00.max.toFixed(2)}`,
        ]
      : []),
  ].join("\n");
}

export type Extras = {
  from: number;
  to: number;
  every: number;
  /** The grade's filters alone, and with an HDR source's tone map first. */
  grade?: string;
  sdr?: string;
  detail?: boolean;
  reference?: { path: string; from?: number; to?: number };
  images?: boolean;
};

/** What `detail`, `reference` and `images` add to the report, a block each. */
export async function extras(path: string, o: Extras): Promise<string[]> {
  const span = Math.max(0.04, o.to - o.from);
  const step = Math.max(o.every, span / 60);
  const out: string[] = [];
  if (o.detail || o.reference) {
    const frames = Math.max(1, Math.round(span / step));
    const clip = await samples(path, { from: o.from, to: o.to, frames, filter: o.grade });
    if (o.detail) out.push(detail(clip));
    if (o.reference) {
      const { path: ref, from = 0, to } = o.reference;
      const where = `${ref}${from || to !== undefined ? ` from ${from} s${to === undefined ? "" : ` to ${to} s`}` : ""}`;
      out.push(comparison(compare(clip, await samples(ref, { from, to })), where));
    }
  }
  if (o.images) {
    const files = await scopeImages(path, { from: o.from, to: o.to, step, sdr: o.sdr });
    out.push(
      `scope pictures, averaged over the frames measured:\n${files.map((f, i) => `${SCOPE_IMAGES[i]}: ${f}`).join("\n")}`,
    );
  }
  return out;
}
