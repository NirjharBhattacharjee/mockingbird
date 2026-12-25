/**
 * The words of `scopes`' `detail` and `comparison` blocks (#564): the
 * picture's Oklab numbers said as hue, chroma and lean, so an agent can act
 * on them.
 */
import type { Metrics, Samples, Zone } from "@mockingbird/grade";
import { displayToOklab, toLch } from "@mockingbird/grade/colour";
import { read } from "@mockingbird/grade/metrics";
import { quantiles } from "@mockingbird/grade/stats";

export const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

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
 * every difference the clip's minus the reference's. The distance has no aim: it
 * depends on how alike the two scenes are (#1007).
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
    `distance in JNDs (ΔE_OK 0.02): ${m.sw.toFixed(1)} overall, ${m.swGrade.toFixed(1)} with content balanced, ${m.swTone.toFixed(1)} in lightness, ${m.swColour.toFixed(1)} in colour`,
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
