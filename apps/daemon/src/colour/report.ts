/** A match's metrics in words (docs/COLOUR.md §10): what to read to decide whether to adjust. */
import { type Metrics, ZONES } from "@mockingbird/grade";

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
