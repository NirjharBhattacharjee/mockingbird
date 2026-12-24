/**
 * A picture's YUV matrix against a grade's, which reads all YUV as BT.709 (#1080). HD video is
 * BT.709 whether it's tagged or not; an older camera, a webcam, a phone's app or a JPEG can be
 * BT.601, and says so in its tag. Log footage is left out: a camera's log has a known coding,
 * whatever the file is tagged (docs/COLOUR.md §3).
 */

/** Whether `matrix`, as ffprobe names it, is one of BT.601's two. */
export const is601 = (matrix = "") => matrix === "smpte170m" || matrix === "bt470bg";

type Effects = { name: string; [k: string]: unknown }[] | undefined;

/** Whether `effects` grade a picture that isn't log. */
export const readsTag = (effects: Effects) =>
  !!effects?.some((e) => e.name === "grade" && (e.input ?? "rec709") === "rec709");

/** A BT.601 picture made BT.709, its range as it was. */
export const TO_709 = "scale=out_color_matrix=bt709";
/** An untagged one labelled as what it's read as, its pixels left alone. */
const LABEL = "setparams=colorspace=bt709";

/**
 * The filters a picture in an edit with a grade in it starts with, by its tag: a BT.601 one is
 * converted when it's `graded` itself. One with no tag is only labelled. Without that, ffmpeg took
 * it for BT.601 where it met the grade's BT.709, in a masked part or an insert over it, and turned
 * one into the other.
 */
export function to709(matrix: string, graded: boolean): string | undefined {
  if (is601(matrix)) return graded ? TO_709 : undefined;
  return !matrix || matrix === "unknown" ? LABEL : undefined;
}
