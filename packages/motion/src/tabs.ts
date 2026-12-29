import { availableParallelism } from "node:os";

/** What a draw is planned to stay under when nobody says: a third of an 8 GB computer. */
const MEMORY = 8e9 / 3;

/** A drawing on the GPU is no quicker with more: 1080p took 4.7 s in 8 tabs and 4.0 s in 4 (#1357). */
const GPU_TABS = 4;

/** What decides how much memory a draw takes. */
export type Load = {
  width: number;
  height: number;
  /** There's a video to decode. */
  video?: boolean;
  /** It's encoded as ProRes 4444, which takes more than H.264. */
  alpha?: boolean;
  /** The page draws with WebGL or WebGPU. */
  gpu?: boolean;
};

/**
 * How many tabs draw at once: one per core up to 8, as long as Chrome and both ffmpegs should stay
 * under `memory` bytes, and always one (#1357). In MB, and over what every draw measured on an
 * 8-core M3 took. 3 or 4 s of a page of the kit's over a video: 805, 1350 and 2006 at 1080x1920 in
 * 1, 4 and 8 tabs, and 2992, 3851 and 4143 at 2160x3840 in 2, 4 and 5. A longer draw takes no more:
 * 30 s in those 8 took 2032, and 9 s in those 5 4166. With no video 2150, 2851 and 4319 there in 2, 4
 * and 8, and 3025 and 4080 in 2 and 5 see-through; WebGL over a video at 1080x1920 1731 and 2566 in
 * 2 and 4.
 * ponytail: a page's own pictures aren't counted.
 */
export function tabsFor(
  { width, height, video, alpha, gpu }: Load,
  memory = MEMORY,
  cores = availableParallelism(),
): number {
  const mp = (width * height) / 1e6;
  const rest = 250 + mp * ((alpha ? 225 : 150) + (video ? 110 : 0));
  const tab = gpu ? 120 + mp * 170 : 100 + mp * 44;
  const fit = Math.floor((memory / 1e6 - rest) / tab);
  return Math.max(1, Math.min(gpu ? GPU_TABS : 8, cores, fit));
}
