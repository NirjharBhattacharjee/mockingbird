/**
 * A long clip cut into pieces for the segment cache (#567). The cache keeps
 * runs of whole clips, so a text changed over a minute-long clip encoded the
 * whole minute again: in pieces, only the ones under it are. A clip is cut
 * only where that renders as it would whole: played at its own speed, its
 * framing still, no transition or J/L cut, and only effects that look the
 * same on any stretch of it.
 */

/** How long a piece runs, in seconds of the source. */
export const PIECE_SECONDS = 10;

/** Effects that do the same to every frame, so a clip in pieces looks as it does whole. */
const STEADY = new Set(["grade", "color", "lut", "vignette", "sharpen", "blur", "crop", "gain"]);

type Cuttable = {
  from: number;
  to: number;
  speed?: number;
  moves?: unknown[];
  transition?: unknown;
  sound?: unknown;
  effects?: { name: string; mask?: unknown }[];
};

const steady = (c: Cuttable) =>
  (c.speed ?? 1) === 1 &&
  !c.moves?.length &&
  !c.transition &&
  !c.sound &&
  (c.effects ?? []).every((e) => STEADY.has(e.name) && !e.mask);

/**
 * `clips` with each steady one cut on the source's own grid of `every`
 * seconds, so trimming a clip's ends keeps the pieces between them. No
 * piece is shorter than half of `every`.
 */
export function inPieces<C extends Cuttable>(clips: C[], every = PIECE_SECONDS): C[] {
  return clips.flatMap((c) => {
    if (!steady(c)) return [c];
    const out: C[] = [];
    let from = c.from;
    for (let at = (Math.floor(c.from / every) + 1) * every; at <= c.to - every / 2; at += every) {
      if (at - from < every / 2) continue;
      out.push({ ...c, from, to: at });
      from = at;
    }
    out.push({ ...c, from, to: c.to });
    return out;
  });
}
