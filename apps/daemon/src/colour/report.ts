/** A match's metrics in words (docs/COLOUR.md §10): what to read to decide whether to adjust. */
import { type Metrics, ZONES } from "@mockingbird/grade";
import type { BalanceErrors } from "@mockingbird/grade/balance-read";
import type { FilmRead } from "@mockingbird/grade/film-read";

/** A delta of Oklab a, b or L as "0.02 redder", or nothing when it's under 0.005. */
const by = (v: number, plus: string, minus: string) =>
  Math.abs(v) < 0.005 ? undefined : `${Math.abs(v).toFixed(3)} ${v > 0 ? plus : minus}`;

/** `m`, the clip against the reference, one line each: the distances, each zone, skin, the palette. */
export function metricWords(m: Metrics): string[] {
  const lines = [
    `distance to the reference ${m.swGrade.toFixed(2)} JND (tone ${m.swTone.toFixed(2)}, colour ${m.swColour.toFixed(2)}; all of the picture ${m.sw.toFixed(2)}); under 1 is not noticeable`,
    `tone curve: lightness ${m.tone.w1.toFixed(3)} apart, ${m.tone.curveDist.toFixed(3)} once the medians agree`,
  ];
  for (const z of ZONES) {
    const d = m.zones[z];
    const parts = [
      by(d.da, "redder", "greener"),
      by(d.db, "yellower", "bluer"),
      by(d.dl, "lighter", "darker"),
    ].filter(Boolean);
    lines.push(`${z}: ${parts.length ? `${parts.join(", ")} than the reference` : "matches"}`);
  }
  if (m.skin)
    lines.push(
      `skin: hue ${m.skin.dh.toFixed(1)}° from the reference's (counter-clockwise is +), chroma ×${m.skin.cRatio.toFixed(2)}, lightness ${m.skin.dl.toFixed(3)}`,
    );
  lines.push(
    `palette: ${m.palette.emd.toFixed(1)} ΔE2000 to move one to the other${m.palette.unmatched.length ? `; the reference's colours ${m.palette.unmatched.join(", ")} have none like them in the clip` : ""}`,
  );
  return lines;
}

/** A balance's errors in words, each 0 when balanced (docs/COLOUR_BALANCE.md). */
export function balanceWords(e: BalanceErrors): string[] {
  const f = (v: number) => v.toFixed(3);
  return [
    `white balance: ${f(e.whiteBalance)} off neutral (the largest red or blue gain off 1)`,
    `exposure: median luma ${e.exposure >= 0 ? "+" : "−"}${f(Math.abs(e.exposure))} from 0.45`,
    `black point: ${f(e.black)} above 0.02`,
    `saturation: ${e.saturation ? `${f(Math.abs(e.saturation))} band widths ${e.saturation < 0 ? "under" : "over"} the plausible band` : "in the plausible band"}`,
    `skin: ${e.skin ? `${e.skin.toFixed(1)}° off the skin-tone line` : "too little to read"}`,
    `total error ${f(e.total)}`,
  ];
}

/** What a film grade reads off a picture, in words (docs/COLOUR_FILM.md). */
export function filmWords(r: FilmRead): string[] {
  const tint = (t?: [number, number]) =>
    t
      ? [by(t[0] / 100, "red", "green"), by(t[1] / 100, "yellow", "blue")]
          .filter(Boolean)
          .join(", ") || "neutral"
      : "too coloured to read";
  const [, q5, , q50, , q95] = r.q.map((v) => v.toFixed(2));
  return [
    `luma: blacks ${q5}, middle ${q50}, brights ${q95} (5th, 50th and 95th percentiles)`,
    `tint: shadows ${tint(r.shadows)}; mids ${tint(r.mids)}; highlights ${tint(r.highs)}`,
    `colour: ${r.chroma.toFixed(3)} at the 95th percentile of chroma`,
    r.skin
      ? `skin: hue ${r.skin.hue.toFixed(0)}° (films sit at 49 to 74), chroma ${r.skin.chroma.toFixed(3)} (0.03 to 0.09), ${(r.skin.share * 100).toFixed(0)}% of the picture; warm wood reads as skin too`
      : "skin: too little to read",
  ];
}
