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
 * under `memory` bytes, and always one (#1357). In MB, fitted a little high to whole draws measured
 * on an 8-core M3: 1080x1920 over a video took 1053, 1274, 1600 and 2097 with 1, 2, 4 and 8 tabs
 * (2528 with 8 for 30 s), 2160x3840 3961 and 4761 with 2 and 4, and WebGL at 1080x1920 1723, 2482
 * and 3995 with 2, 4 and 8.
 * ponytail: a page's own pictures aren't counted, and ffmpeg takes more on a computer with more cores.
 */
export function tabsFor(
  { width, height, video, alpha, gpu }: Load,
  memory = MEMORY,
  cores = availableParallelism(),
): number {
  const mp = (width * height) / 1e6;
  const engine = 60;
  const encoder = 90 + mp * (alpha ? 265 : 205);
  const decoder = video ? mp * 115 : 0;
  const browser = 100 + mp * 30;
  const tab = gpu ? 60 + mp * 165 : 90 + mp * 40;
  const fit = Math.floor((memory / 1e6 - engine - encoder - decoder - browser) / tab);
  return Math.max(1, Math.min(gpu ? GPU_TABS : 8, cores, fit));
}
