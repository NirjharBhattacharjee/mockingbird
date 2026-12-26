import { lengthOf } from "@mockingbird/timeline";
import { RGB } from "../effects/clear.ts";
import type { Transfer } from "../inspect/hdr.ts";
import { BT709, toSdrFor } from "../inspect/hdr.ts";
import { gradedAs, is601, needs709, RGB_709, TO_709, to709 } from "../inspect/matrix.ts";
import { timeline } from "./camera.ts";
import type { Clip } from "./types.ts";

type Graded = { effects?: Clip["effects"] };

/**
 * How each clip's picture is read (docs/RENDER.md, "A file's colours"): `sdr` is the filters it
 * starts with, if any, and `made` whether the whole edit is made BT.709. `drawn` is whether it has
 * captions or texts.
 */
export function colours(
  clips: Clip[],
  inserts: Graded[],
  adjust: { from: number; to: number; effects: Clip["effects"] }[],
  of: (c: Clip) => { transfer?: Transfer; matrix: string; pix: string },
  drawn: boolean,
): { sdr: (string | undefined)[]; made: boolean } {
  // An HDR source is brought to SDR first, or it comes out flat and grey (#252). The
  // SDR clips beside one are labelled BT.709 to match, or an untagged clip first (or
  // a segment of only SDR clips) leaves the whole file untagged. A BT.601 one is made it.
  const hdr = clips.some((c) => of(c).transfer);
  // A grade is BT.709, so the clips it's on, beside or under are read as that, or made it (#1080).
  const graded = [...clips, ...inserts, ...adjust].some((c) => gradedAs(c.effects));
  // So is an edit with a picture or words over a clip with no tag, or one beside a tagged clip.
  // And one with RGB footage, which has no matrix of its own (#1248).
  const isRgb = (c: Clip) => RGB.test(of(c).pix);
  const under = needs709(
    clips.map((c) => (isRgb(c) ? "" : of(c).matrix)),
    drawn || !!inserts.length || clips.some(isRgb),
  );
  const { starts } = timeline(clips);
  const as709 = (c: Clip, i: number) => {
    const from = starts[i] as number;
    const over = adjust.filter((a) => a.from < from + lengthOf(c) && a.to > from);
    const as = gradedAs(c.effects, ...over.map((a) => a.effects));
    if (isRgb(c) && (hdr || graded || under)) return hdr ? `${RGB_709},${BT709}` : RGB_709;
    if (hdr) return is601(of(c).matrix) && as !== "log" ? `${TO_709},${BT709}` : BT709;
    return graded || under ? to709(of(c).matrix, graded ? as === "tag" : under) : undefined;
  };
  const sdr = clips.map((c, i) => toSdrFor(of(c).transfer) ?? as709(c, i));
  return { sdr, made: hdr || graded || under };
}
