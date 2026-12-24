import { CLEAR, RGB } from "../effects/clear.ts";
import { toSdrFor } from "../inspect/hdr.ts";
import { readsTag, to709 } from "../inspect/matrix.ts";
import { probe } from "../inspect/probe.ts";
import type { Insert } from "./types.ts";

/** How an insert's file is read (#252, #887, #1080). */

/** Files ffmpeg reads as one still picture, which then has to be repeated to last. */
export const STILL = /\.(png|jpe?g|webp|heic|bmp|tiff?)$/i;

/** An insert as the graph takes it: `sdr`, its first filters; whether it's see-through and RGB. */
export type Read = Insert & { sdr?: string; clear?: boolean; rgb?: boolean };

/** `insert` with what its file says of how to read it. A still with no effects needs nothing. */
export async function read(insert: Insert): Promise<Read> {
  const still = STILL.test(insert.path);
  const fx = !!insert.effects?.length;
  if (still && !fx) return insert;
  const { transfer, pix, matrix } = await probe(insert.path, { grid: false });
  const graded = insert.effects?.some((e) => e.name === "grade");
  const sdr =
    (still ? undefined : toSdrFor(transfer)) ??
    (graded && !RGB.test(pix) ? to709(matrix, readsTag(insert.effects)) : undefined);
  return {
    ...insert,
    ...(sdr && { sdr }),
    // Whether it can be see-through, which its effects keep (#887).
    ...(fx && CLEAR.test(pix) && { clear: true }),
    ...(RGB.test(pix) && { rgb: true }),
  };
}

/** The ffmpeg arguments that open each of `inserts`. */
export const opening = (inserts: { path: string }[]) =>
  inserts.flatMap(({ path }) => [...(STILL.test(path) ? ["-loop", "1"] : []), ...["-i", path]]);
