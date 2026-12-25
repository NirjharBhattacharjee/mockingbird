import { basename } from "node:path";
import { CLEAR, RGB } from "../effects/clear.ts";
import { toSdrFor } from "../inspect/hdr.ts";
import { gradedAs, to709 } from "../inspect/matrix.ts";
import { notDrawn } from "../inspect/photo.ts";
import { probe } from "../inspect/probe.ts";
import { asPng } from "../inspect/stream.ts";
import type { Insert } from "./types.ts";

/** How an insert's file is read (#252, #887, #1080, #1083). */

/** Files ffmpeg reads as one still picture, which then has to be repeated to last. Any other photo is made one (`asPng`). */
export const STILL = /\.(png|jpe?g|webp|bmp|tiff?)$/i;

/** An insert as the graph takes it: `sdr`, its first filters; whether it's see-through and RGB; the decoder it needs. */
export type Read = Insert & { sdr?: string; clear?: boolean; rgb?: boolean; decoder?: string };

/**
 * The decoders that read VP8's and VP9's transparency: ffmpeg's own leave it out, so the picture
 * came out solid black there (#1083).
 */
const SEES_THROUGH: Record<string, string> = { vp8: "libvpx", vp9: "libvpx-vp9" };

/** Those of them this ffmpeg has, asked only when a picture needs one, and again until there are some: one can be installed. */
let has: string[] = [];
function decoderFor(codec: string): string | undefined {
  if (!has.length)
    has =
      Bun.spawnSync(["ffmpeg", "-hide_banner", "-decoders"], { stderr: "ignore" })
        .stdout.toString()
        .match(/\blibvpx\S*/g) ?? [];
  return has.find((name) => name === SEES_THROUGH[codec]);
}

/**
 * `insert` with what its file says of how to read it. A still with no effects needs nothing. A
 * video with no tag is labelled BT.709, whatever is under it (#1225): ffmpeg took it for BT.601
 * over a tagged clip, and changed its colours. A picture with none is, in an edit that's `bt709`.
 */
export async function read(given: Insert, bt709: boolean): Promise<Read> {
  // A photo ffmpeg can't repeat is read from its PNG (#898).
  // ponytail: not held, so a render over an hour can lose it to a full cache, as it can an overlay.
  const insert = { ...given, path: await asPng(given.path) };
  const still = STILL.test(insert.path);
  const fx = !!insert.effects?.length;
  if (still && !fx) return insert;
  const { transfer, pix, matrix, codec, alpha } = await probe(insert.path, { grid: false });
  // An ffmpeg that draws SVG knows its pixels.
  const drawing = /^(unknown)?$/.test(pix) && notDrawn(basename(given.path));
  if (drawing) throw new Error(drawing);
  const decoder = alpha ? decoderFor(codec) : undefined;
  // libvpx hands over VP8 without the file's tag, and ffmpeg took it for BT.601 (#983).
  const tagged = decoder === "libvpx" && matrix && matrix !== "unknown";
  const sdr = [
    tagged ? `setparams=colorspace=${matrix}` : undefined,
    (still ? undefined : toSdrFor(transfer)) ??
      ((bt709 || !still) && !RGB.test(pix)
        ? to709(matrix, gradedAs(insert.effects) === "tag")
        : undefined),
  ]
    .filter(Boolean)
    .join(",");
  return {
    ...insert,
    ...(sdr && { sdr }),
    // Whether it can be see-through, which its effects keep (#887).
    ...(fx && (CLEAR.test(pix) || decoder) && { clear: true }),
    ...(RGB.test(pix) && { rgb: true }),
    ...(decoder && { decoder }),
  };
}

/** The ffmpeg arguments that open each of `inserts`. */
export const opening = (inserts: { path: string; decoder?: string }[]) =>
  inserts.flatMap(({ path, decoder }) => [
    ...(STILL.test(path) ? ["-loop", "1"] : []),
    ...(decoder ? ["-c:v", decoder] : []),
    ...["-i", path],
  ]);

/** What `render` adds when an insert's transparency was left out, or "". */
export async function solidNote(inserts: Insert[] = []): Promise<string> {
  const files = [...new Set(inserts.map((i) => i.path))].filter((f) => /\.(webm|mkv)$/i.test(f));
  const solid: string[] = [];
  for (const f of files) {
    const { alpha, codec } = await probe(f, { grid: false });
    if (alpha && !decoderFor(codec)) solid.push(`"${basename(f)}"`);
  }
  if (!solid.length) return "";
  const [is, it] = solid.length > 1 ? ["are", "they're"] : ["is", "it's"];
  return `. ${solid.join(" and ")} ${is} see-through in places, which this ffmpeg can't read (it has no libvpx), so ${it} drawn solid. Install an ffmpeg with libvpx, or make the clip a ProRes 4444 .mov.`;
}
