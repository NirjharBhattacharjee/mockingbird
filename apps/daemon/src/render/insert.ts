import { basename } from "node:path";
import { RGB } from "../effects/clear.ts";
import { CLEAR, decoderFor, labelled } from "../inspect/clear.ts";
import { toSdrFor } from "../inspect/hdr.ts";
import { gradedAs, to709 } from "../inspect/matrix.ts";
import { isWebp, moves } from "../inspect/moves.ts";
import { probe } from "../inspect/probe.ts";
import { asPng } from "../inspect/stream.ts";
import type { Insert } from "./types.ts";

/** How an insert's file is read (#252, #887, #1080, #1083). */

/** Files ffmpeg reads as one still picture, which the graph then repeats to last. Any other photo is made one (`asPng`). */
const STILL = /\.(png|jpe?g|webp|bmp|tiff?)$/i;

/** Whether `path` is one still picture: named as one, and not moving by what's in it (#1383). */
export const isStill = (path: string) => STILL.test(path) && !moves(path);

/** An insert as the graph takes it: `sdr`, its first filters; whether it's one still picture, see-through and RGB; the decoder it needs. */
export type Read = Insert & {
  sdr?: string;
  still?: boolean;
  clear?: boolean;
  rgb?: boolean;
  decoder?: string;
};

/**
 * `insert` with what its file says of how to read it. A still with no effects needs nothing, unless
 * it's blended: only one that can be see-through is laid a second time (#1230). A
 * video with no tag is labelled BT.709, whatever is under it (#1225): ffmpeg took it for BT.601
 * over a tagged clip, and changed its colours. A picture with none is, in an edit that's `bt709`.
 */
export async function read(given: Insert, bt709: boolean): Promise<Read> {
  // A photo ffmpeg can't repeat is read from its PNG (#898).
  // ponytail: not held, so a render over an hour can lose it to a full cache, as it can an overlay.
  const path = await asPng(given.path);
  const still = isStill(path);
  const insert = { ...given, path, ...(still && { still }) };
  const fx = !!insert.effects?.length;
  const blends = !!insert.blend && insert.blend !== "normal";
  if (still && !fx && !blends) return insert;
  const { transfer, pix, matrix, codec, alpha, size } = await probe(path, { grid: false });
  // An ffmpeg before 9 takes an animated WebP, and reads nothing of it.
  if (size === "0x0" && isWebp(path)) {
    throw new Error(
      `This computer's ffmpeg can't read the moving picture in ${basename(path)}: an animated WebP takes ffmpeg 9 or newer. Save it as a GIF or a video and use that.`,
    );
  }
  const decoder = alpha ? decoderFor(codec) : undefined;
  const clear = CLEAR.test(pix) || !!decoder;
  // A blend alone changes nothing about how a still is read.
  if (still && !fx) return clear ? { ...insert, clear } : insert;
  const sdr = [
    labelled(decoder, matrix),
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
    // Whether it can be see-through, which its effects and its blend keep (#887, #907).
    ...((fx || blends) && clear && { clear }),
    ...(RGB.test(pix) && { rgb: true }),
    ...(decoder && { decoder }),
  };
}

/** The ffmpeg arguments that open each of `inserts`. */
export const opening = (inserts: { path: string; decoder?: string }[]) =>
  inserts.flatMap(({ path, decoder }) => [...(decoder ? ["-c:v", decoder] : []), "-i", path]);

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
