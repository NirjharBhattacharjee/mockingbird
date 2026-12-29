import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import type { PageFont } from "@mockingbird/motion";
import { lengthOf } from "@mockingbird/timeline";
import { mockingbirdHome } from "../runtime.ts";
import { CLIPS_PER_PASS, type Fits, fewEnough, type Over } from "./batch.ts";
import { frameAt } from "./camera.ts";
import type { Placed } from "./place.ts";
import { codeHash, ENGINE_CODE, fontStamps } from "./stamp.ts";
import type { Shaped } from "./types.ts";

/** How long a segment runs, in seconds, before a clip that marks an end may end it, and before any clip does (#165, #890). */
const SEGMENT_SECONDS = { least: 6, most: 20 };

/** A clip that plays this many seconds or more always marks an end; a shorter one does by chance, the likelier the longer it is. */
const MARK_SECONDS = 7;

/**
 * Whether a segment may end after `clip`, told from the clip alone (#890):
 * its source, its stretch and its settings, never its place. So the segments
 * after a clip that's taken out end where they did before. The source goes by
 * its name, so a project moved to another folder is cut the same.
 *
 * Simulated, 200 edits of 300 clips each with one of the first 15 taken out, segments drawn again,
 * mean and 90th percentile of all, ending them by length alone and by these marks:
 *
 * | Clip lengths | By length    | By marks    |
 * | ------------ | ------------ | ----------- |
 * | 1.5 s        | 42.5, 43/43  | 1.3, 2/41   |
 * | 1 to 2 s     | 18.3, 42/42  | 1.3, 2/39   |
 * | 0.3 to 1 s   | 9.9, 19/19   | 1.1, 2/17   |
 * | 2 to 6 s     | 7.9, 17/99   | 1.5, 3/107  |
 * | 3 to 20 s    | 0.7, 2/209   | 0.3, 1/251  |
 */
// ponytail: the same stretch of one file many times over all marks or none does; then segments end by length alone, as before #890.
function marks({ at, frames, heard, held, piece, sdr, path, ...own }: Shaped & Placed) {
  const said = JSON.stringify([basename(path ?? ""), own]);
  const share = createHash("sha256").update(said).digest().readUInt32BE() / 2 ** 32;
  return share * MARK_SECONDS < lengthOf(own);
}

/** The `layers` that are over some of `run`, by the frames they show on. */
export function across<L extends Over>(run: Placed[], layers: L[], fps: number): L[] {
  const [from, to] = [run[0] as Placed, run.at(-1) as Placed];
  return layers.filter(
    (l) => frameAt(l.from, fps) < to.at + to.frames && frameAt(l.to, fps) > from.at,
  );
}

/**
 * Where a project's render is cut into cached segments (#165): runs of
 * clips, as [first, end) indexes. A segment ends after a clip that `marks` an
 * end once it's SEGMENT_SECONDS.least long, and at any clip edge once it's
 * SEGMENT_SECONDS.most long or no more clips fit, but never where a transition
 * joins two clips or an insert plays across the edge: the insert, a video,
 * would start over. Captions and texts are still pictures, so each segment
 * draws its part of one that crosses. The clips are placed (see `place`), and
 * an insert crosses by the frames it shows on at `fps`.
 * A segment ends at the last edge it can before a stretch without one takes it
 * past what `fits`, so only clips that can't be parted at all make a longer
 * one, and the segments beside it are kept as ever (#901). What fits goes by the
 * computer's memory, so another one can cut the same edit elsewhere (#1356).
 */
export function segments(
  clips: (Shaped & Placed)[],
  inserts: Over[],
  fps: number,
  fits: Fits = fewEnough,
): [number, number][] {
  /** Whether clips `a` up to `b` fit in one ffmpeg, with what's laid over them. */
  const room = (a: number, b: number) => {
    const run = clips.slice(a, b);
    return fits(run, across(run, inserts, fps));
  };
  const runs: [number, number][] = [];
  let first = 0;
  // The last edge since `first` a segment could end at, and the last after a clip that marks an end.
  let clean = 0;
  let marked = 0;
  for (let i = 1; i <= clips.length; i++) {
    const next = clips[i];
    // A J or L cut moves the sound's edge off the picture's, and concat would
    // start the next file's sound after this one's: keep that edge inside a segment.
    const crossed =
      next &&
      (next.transition ||
        next.heard.from !== next.at ||
        inserts.some((s) => frameAt(s.from, fps) < next.at && frameAt(s.to, fps) > next.at));
    if (crossed) continue;
    if (clean > first && !room(first, i)) {
      runs.push([first, clean]);
      first = clean;
    }
    clean = i;
    if (!next) break;
    const last = clips[i - 1] as Shaped & Placed;
    if (marks(last)) marked = i;
    // Full for its memory, a few clips in: ending there each time, one clip taken out moved every
    // end after it (#890). So it ends after the last clip in it that marks an end, if one does.
    if (marked > first && i - first < CLIPS_PER_PASS && !room(first, i + 1)) {
      runs.push([first, marked]);
      first = marked;
      if (first === i) continue;
    }
    const seconds = (next.at - (clips[first] as Placed).at) / fps;
    const long =
      seconds >= SEGMENT_SECONDS.most ||
      !room(first, i + 1) ||
      (seconds >= SEGMENT_SECONDS.least && marked === i);
    // Each piece of a clip (#567) is a segment of its own, so a trim re-renders one.
    if (long || (next.piece && last.piece)) {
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
