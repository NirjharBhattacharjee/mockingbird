/**
 * A picture's YUV matrix against a grade's, which reads all YUV as BT.709 (#1080). HD video is
 * BT.709 whether it's tagged or not; an older camera, a webcam, a phone's app or a JPEG can be
 * BT.601, and says so in its tag. Log footage is left out: a camera's log has a known coding,
 * whatever the file is tagged (docs/COLOUR.md §3).
 */

/** Whether `matrix`, as ffprobe names it, is one of BT.601's two. */
export const is601 = (matrix = "") => matrix === "smpte170m" || matrix === "bt470bg";

const untagged = (matrix: string) => !matrix || matrix === "unknown";

/**
 * A picture scaled to `w` wide for a JPEG, which every viewer reads as full-range BT.601. ffmpeg
 * leaves BT.709 as it is there, and red came out 233, 0, 2 (#1213). Its usual rounding makes a grey
 * 2 levels darker on the way, and exact rounding takes no longer. For a picture with no tag,
 * `to709` goes first, or ffmpeg takes it for BT.601.
 */
export const toJpeg = (w: number | string) =>
  `scale=${w}:-2:out_color_matrix=bt601:out_range=pc:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp`;

/**
 * Whether an edit is made BT.709 for its clips with no tag, by its clips' matrices in order, and
 * whether anything's drawn `over` them: ffmpeg made a PNG BT.601 over one (#1138), captions and
 * texts too, and changed the clips when only some had a tag (#1212). Not when a BT.601 clip is
 * first: the file is BT.601 then, a PNG is right in it, and the untagged clip would be changed.
 */
export const needs709 = (matrices: string[], over: boolean) =>
  matrices.some(untagged) && !is601(matrices[0]) && (over || !matrices.every(untagged));

type Effects = { name: string; [k: string]: unknown }[] | undefined;

/**
 * What the first grade a picture meets, in its own effects and then in each of those `over` it,
 * takes it for: "tag" for what its tag says, "log" for a camera's log. Undefined if none grades it.
 * Only the first one decides: a grade gives BT.709, so any after it reads that.
 */
export function gradedAs(...stacks: Effects[]): "tag" | "log" | undefined {
  const first = stacks.flatMap((s) => s ?? []).find((e) => e.name === "grade");
  return first && ((first.input ?? "rec709") === "rec709" ? "tag" : "log");
}

/**
 * A BT.601 picture made BT.709, its range as it was. With ffmpeg's usual rounding a grey came out
 * 1 to 2 levels darker each time, and more on an Intel processor than on a Mac's. No size changes
 * here, so `neighbor` only has each colour sample shared by its pixels as it was: as exact as
 * bicubic, and nearly three times as fast.
 */
export const TO_709 =
  "scale=out_color_matrix=bt709:flags=neighbor+accurate_rnd+full_chroma_int+full_chroma_inp";
/**
 * An RGB picture made BT.709 (#1248). Left to itself ffmpeg makes it BT.601, with no tag to say so,
 * and players read that as BT.709: a red came out 240, 57, 21. Its colour isn't halved yet, as the
 * picture may still be cropped.
 */
export const RGB_709 = `${TO_709}:out_range=tv,format=yuv444p|yuv444p10le`;
/** An untagged one labelled as what it's read as, its pixels left alone. */
export const LABEL = "setparams=colorspace=bt709";

/**
 * The filters a picture in an edit that's BT.709 starts with, by its tag: a BT.601 one is
 * converted when it's to be `made` BT.709, as for a grade of its own. One with no tag is only
 * labelled. Without that, ffmpeg took it for BT.601 where it met the grade's BT.709, in a masked
 * part or an insert over it, and turned one into the other.
 */
export function to709(matrix: string, made: boolean): string | undefined {
  if (is601(matrix)) return made ? TO_709 : undefined;
  return untagged(matrix) ? LABEL : undefined;
}
