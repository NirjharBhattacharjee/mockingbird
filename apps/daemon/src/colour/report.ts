/** A match's metrics in words (docs/COLOUR.md §10): what to read to decide whether to adjust. */
import { type Metrics, ZONES } from "@mockingbird/grade";
import type { Tones } from "@mockingbird/grade/film-read";
import { footageWords } from "@mockingbird/grade/footage";
import { MANY } from "../inspect/samples.ts";
import type { Scene } from "./grade.ts";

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

/** Stops off neutral in words, or nothing when it's too little to see. */
const stops = (v: number, plus: string, minus: string) =>
  Math.abs(v) < 0.05 ? undefined : `${Math.abs(v).toFixed(2)} stops ${v > 0 ? plus : minus}`;
const tint = (l: { warm: number; green: number }) =>
  [stops(l.warm, "warm", "cool"), stops(l.green, "green", "magenta")].filter(Boolean).join(" and ");

/** How to read `sceneWords`' numbers, said once. */
export const NUMBERS =
  "before > after. light: read off what's bright and plain, and what was taken out. tone: luma's 5th, 50th and 95th percentiles. colour: chroma's 95th. faces: hue, chroma and luma (finished films: 41 to 58°, 0.03 to 0.09)";

/** What a scene's grade measured and did (docs/COLOUR_FILM.md). `relight` is what was asked for. */
export function sceneWords(whole: Scene, relight?: number) {
  const { before, after, strength } = whole;
  const took = { warm: strength * whole.took.warm, green: strength * whole.took.green };
  const scene = { ...whole, took };
  const both = (f: (r: Tones) => string) => `${f(before)} > ${f(after)}`;
  const doubts = doubtsOf(scene, relight);
  // It holds for the next grade too, so whoever reads this can take it back.
  const said =
    typeof whole.light === "object"
      ? " (`white`, off the point given)"
      : whole.light === "auto"
        ? ""
        : ` (\`light: "${whole.light}"\`)`;
  return {
    ...(strength === 1 ? {} : { strength }),
    light: `${
      before.light.sure < 0.2
        ? "nothing bright and plain enough to read it off, so it stays as it came: `white` if it's wrong"
        : `${tint(before.light) || "neutral"}; took out ${tint(took) || "nothing"}`
    }${said}`,
    tone: both((r) => [1, 3, 5].map((i) => (r.q[i] as number).toFixed(2)).join(" ")),
    colour: both((r) => r.chroma.toFixed(3)),
    ...(before.skin?.face && after.skin
      ? {
          faces: both(({ skin }) =>
            skin
              ? `${skin.hue.toFixed(0)}° ${skin.chroma.toFixed(3)} ${skin.luma.toFixed(2)}`
              : "none",
          ),
        }
      : {}),
    ...(doubts.length ? { doubts } : {}),
  };
}

/** What only somebody who sees the picture can settle, and what to do about it. */
function doubtsOf({ before, after, took, shots, light }: Scene, relight?: number): string[] {
  const out: string[] = [];
  const [was, is] = [before.q[6] as number, after.q[6] as number];
  // All but black: there's nothing to doubt.
  if (was < 0.05) return out;
  const left = { warm: before.light.warm - took.warm, green: before.light.green - took.green };
  const tinted =
    before.light.sure > 0.2 && (Math.abs(left.warm) > 0.35 || Math.abs(left.green) > 0.15);
  if (tinted && light === "auto")
    out.push(
      `The light reads ${tint(before.light)}, and ${tint(left)} is still there: more often than not that's the place (a lamp, a low sun, sand, a hazy sky, a wall of one colour). If the camera was set wrong and white things look tinted, grade these clips again with light "white", or better with \`white\` on something in the picture that should be white or grey.`,
    );
  if (tinted && light === "white")
    out.push(
      `The light reads ${tint(before.light)}, and ${tint(left)} is still there: light "white" goes only so far on what it reads by itself. \`white\` on something in the picture that should be white or grey takes out all of it.`,
    );
  for (const { id, cuts } of shots.filter((s) => s.cuts.length)) {
    const at = cuts.slice(0, 5).map((c) => Number(c.toFixed(2)));
    const least = cuts.length < MANY ? "" : "at least ";
    const more =
      cuts.length > at.length ? ` and ${least}${cuts.length - at.length} more times` : "";
    out.push(
      `${id} cuts to another picture at ${at.join(", ")} s of its file${more}, and one grade can't suit them all. Split it there (\`edit\`'s {op:"split", id, at}) and grade again.`,
    );
  }
  const odd = shots.find((s) => s.kind.kind !== "display" && s.base.input === "rec709");
  if (odd) out.push(`${odd.id}: ${footageWords(odd.kind)}`);
  if (is > 1.3 * was)
    out.push(
      `Nothing in it was bright, so it was brought up ${(2.4 * Math.log2(is / was)).toFixed(1)} stops. A night that's meant to be dark wants a lower \`strength\` or film "moody"; look for noise too.`,
    );
  const face = after.skin?.face ? after.skin : undefined;
  if (face && before.skin && before.skin.luma > 0.78)
    out.push(
      `The faces came in burnt (luma ${before.skin.luma.toFixed(2)}): what's white in them has no colour left to bring back.`,
    );
  if (face && relight === undefined && face.luma < 0.3 && (after.q[5] as number) > 0.6)
    out.push(
      `The faces are dark (luma ${face.luma.toFixed(2)}) in a bright picture. If they're in shade, \`relight\` 1 to 1.5 on these clips puts a soft window of light on them. If it's dark skin in good light, it's right as it is.`,
    );
  if (face && (face.hue < 32 || face.hue > 66 || face.chroma > 0.1))
    out.push(
      `The faces are still ${face.hue < 32 ? "pink or red" : face.hue > 66 ? "yellow or green" : "strongly coloured"} (hue ${face.hue.toFixed(0)}°, chroma ${face.chroma.toFixed(3)}; finished films sit at 41 to 58 and 0.03 to 0.09). A coloured light on them is fine; anything else isn't: look at a full-size still.`,
    );
  return out;
}
