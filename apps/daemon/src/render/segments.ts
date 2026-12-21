import { join } from "node:path";
import type { PageFont } from "@mockingbird/motion";
import { mockingbirdHome } from "../runtime.ts";
import { CLIPS_PER_PASS } from "./batch.ts";
import { timeline } from "./camera.ts";
import { codeHash, ENGINE_CODE, fontStamps } from "./stamp.ts";
import type { Shaped } from "./types.ts";

/** How long a segment runs before the cache may start another (#165). */
const SEGMENT_SECONDS = 10;

/**
 * Where a project's render is cut into cached segments (#165): runs of
 * clips, as [first, end) indexes. A segment ends at a clip edge once it's
 * SEGMENT_SECONDS long or CLIPS_PER_PASS clips, but never where a transition
 * joins two clips or an insert plays across the edge: the insert, a video,
 * would start over. Captions and texts are still pictures, so each segment
 * draws its part of one that crosses.
 */
export function segments(
  clips: Shaped[],
  inserts: { from: number; to: number }[],
): [number, number][] {
  const { starts } = timeline(clips);
  const runs: [number, number][] = [];
  let first = 0;
  for (let i = 1; i < clips.length; i++) {
    const t = starts[i] as number;
    const long = t - (starts[first] as number) >= SEGMENT_SECONDS || i - first >= CLIPS_PER_PASS;
    // A J or L cut moves the sound's edge off the picture's, and concat would
    // start the next file's sound after this one's: keep that edge inside a segment.
    const next = clips[i];
    const before = clips[i - 1];
    const moved =
      (next?.sound && next.sound.from !== next.from) ||
      (before?.sound && before.sound.to !== before.to);
    // One that ends less than 1 ms past the edge ends on it, as onFrames has it.
    const crossed = next?.transition || moved || inserts.some((s) => s.from < t && s.to > t + 1e-3);
    // Each piece of a clip (#567) is a segment of its own, so a trim re-renders one.
    const piece = next?.piece && before?.piece;
    if ((long || piece) && !crossed) {
      runs.push([first, i]);
      first = i;
    }
  }
  runs.push([first, clips.length]);
  return runs;
}

/** The engine's own code, so a segment drawn by an older engine isn't used again. */
export const ENGINE = codeHash(ENGINE_CODE);

/** Where drawn caption lines are kept between renders (#567), for the fonts they're drawn with. */
export const lineCache = (fonts: PageFont[]) => ({
  dir: join(mockingbirdHome(), "cache", "captions"),
  salt: JSON.stringify([ENGINE, fontStamps(fonts)]),
});
