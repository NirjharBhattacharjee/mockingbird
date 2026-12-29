import { firstOf } from "../inspect/held.ts";
import { type Grid, heldFrom, ON_TIME, probe } from "../inspect/probe.ts";
import { soundFrames } from "../inspect/sound-frames.ts";
import type { Placed } from "./place.ts";
import type { Shaped } from "./types.ts";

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

/** How much sound a piece reads past its end, in seconds, for `fitted` to cut to length. */
const SPARE = 0.05;

/** Effects that do the same to every frame, so a clip in pieces looks as it does whole. */
const STEADY = new Set(["grade", "color", "lut", "vignette", "sharpen", "blur", "crop", "gain"]);

type Cuttable = {
  from: number;
  to: number;
  speed?: number;
  moves?: unknown[];
  transition?: unknown;
  sound?: { from: number; to: number };
  effects?: { name: string; mask?: unknown }[];
  /** Its place in the finished video, in frames: see `place`. */
  at?: number;
  frames?: number;
  heard?: { from: number; to: number };
  /** One of the pieces of a clip, each a segment of its own. */
  piece?: boolean;
  /** Off a grid, when the frame on screen at its start begins; there but undefined on a piece, until it's read. */
  held?: number;
  /** Of a clip's first piece, how long its picture is on before its sound starts, in seconds. */
  hush?: number;
  /** On a grid, the stretch with its picture's frames: see `stretch`. */
  shown?: { from: number; to: number };
};

const steady = (c: Cuttable) =>
  (c.speed ?? 1) === 1 &&
  !c.moves?.length &&
  !c.transition &&
  !c.sound &&
  (c.effects ?? []).every((e) => STEADY.has(e.name) && !e.mask);

/**
 * `clips` with each steady one cut on its source's own grid of `every`
 * seconds, so trimming a clip's ends keeps the pieces between them. No
 * piece is shorter than half of `every`. The clips are placed: see `place`.
 *
 * The pieces have the frames the whole clip has, no more and no fewer, or
 * the picture drifts from the sound by a frame at each cut. So each cut is
 * half way between two frames, where it can't land on the wrong side of one,
 * and the last piece takes what the others leave of the clip's `frames`.
 *
 * The sound is cut on the time of the frame the next piece starts with, where a
 * clip that starts on a frame has it in one pass (#1091). So no cut moves when a
 * clip's start is trimmed, by whole frames or part of one. A clip that starts
 * between two frames opens on the nearest (#1152). Its sound starts with that
 * frame, or at the clip's own start when that's later, and `fitted` fills what's
 * before it: less than half a frame, and not in the middle of a word (#837).
 *
 * A source with a grid (`gridOf`) has to be at the output rate `fps`: at any
 * other rate a piece's frames are chosen from its own start, and they'd differ
 * from the whole's. One without a grid (a phone's, a screen recorder's) shows
 * the frame on screen at each output frame's time, counted from the clip's
 * `held` one. So it's cut right on an output frame, and each piece after the
 * first is opened at the frame held there, which `segmented` reads (#1036).
 * So is a clip of a draft's proxy with a `held` frame, though the proxy can
 * have a grid its source hasn't. A clip from before its picture stays whole:
 * it holds the first frame until that frame's time (#879), and a piece can't
 * be opened at a frame that starts after it does.
 */
export function inPieces<C extends Cuttable>(
  clips: C[],
  fps: number,
  gridOf: (c: C) => Grid | undefined,
  every = PIECE_SECONDS,
): C[] {
  return clips.flatMap((c) => {
    const own = gridOf(c);
    const off = c.held !== undefined;
    const grid = off ? { rate: fps, start: c.from } : own;
    // probe rounds fps to 3 places: 29.97 for 30000/1001.
    if (!steady(c) || !c.frames || !grid || Math.abs(grid.rate - fps) > 5e-4) return [c];
    const frame = (t: number) => (t - grid.start) * grid.rate;
    const first = firstOf(grid, c);
    // From a frame or more before its picture, or by more than a phone's first frame can be late.
    if (frame(c.from) < 1e-6 - 1 || (c.held ?? 0) > c.from + 0.5 / fps) return [c];
    const end = first + c.frames;
    const base = (c.at ?? 0) - first;
    // The piece from source frame `a` up to `b`, in its place.
    const piece = (a: number, b: number) => {
      const at = base + a;
      return { at, frames: b - a, heard: { from: at, to: base + b }, piece: true };
    };
    // Only the first opens where the clip does.
    const held = (n: number) => off && n > 0 && { held: undefined };
    const out: C[] = [];
    // Half a frame before its first frame, as at every cut: the input opens sooner, for the sound.
    let from = off ? c.from : Math.max(0, grid.start + (first - 0.5) / grid.rate);
    let start = first;
    const begins = grid.start + first / grid.rate;
    let heard = off || c.from - begins > 1e-3 ? c.from : begins;
    const hush = Math.max(0, heard - begins);
    for (let k = Math.floor(c.from / every) + 1; k * every <= c.to - every / 2; k++) {
      // The frame that starts the next piece, and half a frame before it.
      const next = Math.round(frame(k * every));
      // Off a grid to the microsecond, as ffmpeg has it: a start trimmed by whole frames then keeps the cut.
      const at = off
        ? Number((grid.start + next / grid.rate).toFixed(6))
        : grid.start + (next - 0.5) / grid.rate;
      if (at - from < every / 2) continue;
      const cut = off ? at : grid.start + next / grid.rate;
      // Read a little past the cut, or it can end a sample short, and the silence there clicks (#1036).
      const sound = { from: heard, to: cut + SPARE };
      const shown = c.shown && { from, to: at };
      out.push({ ...c, from, to: at, shown, sound, ...piece(start, next), ...held(out.length) });
      [from, start, heard] = [at, next, cut];
    }
    if (!out[0]) return [c];
    // Its first frame can start a little before its sound.
    if (hush > 0) out[0].hush = hush;
    const sound = !off && { sound: { from: heard, to: c.to } };
    const shown = c.shown && { from, to: c.shown.to };
    out.push({ ...c, from, shown, ...sound, ...piece(start, end), ...held(out.length) });
    // A proxy's clip says no frame is held with `held` there but undefined: on a grid, none is to be read.
    if (!off) for (const p of out) delete p.held;
    // The clip's own sound edges, which a J cut after it moves off its picture's.
    const [head, tail] = [out[0] as C, out.at(-1) as C];
    if (c.heard && head.heard && tail.heard) {
      head.heard = { ...head.heard, from: c.heard.from };
      tail.heard = { ...tail.heard, to: c.heard.to };
    }
    // A J cut after it can take all of a short last piece's sound: then it stays whole (#845).
    if (out.some((p) => p.heard && p.heard.to <= p.heard.from)) return [c];
    return out;
  });
}

/**
 * `whole`'s clips in the segments `cut` makes of them, each with the number (from 0) of the clip
 * it starts at. The clips are `inPieces`, but a segment that's more than `fits` in one ffmpeg has each
 * clip's pieces in it joined again: they'd never be segments of their own there, and each is an input
 * more (#901, #1356).
 */
export function pieceRuns<C extends Cuttable & Placed>(
  whole: C[],
  fps: number,
  gridOf: (c: C) => Grid | undefined,
  cut: (clips: C[]) => [number, number][],
  fits: (clips: C[]) => boolean,
): { clips: C[]; first: number }[] {
  const pieces = whole.flatMap((c, of) => inPieces([c], fps, gridOf).map((p) => ({ p, of })));
  return cut(pieces.map(({ p }) => p)).map(([a, b]) => {
    const run = pieces.slice(a, b);
    const first = run[0]?.of ?? 0;
    const own = run.map(({ p }) => p);
    if (fits(own)) return { clips: own, first };
    const clips: C[] = [];
    for (const [i, { p, of }] of run.entries()) {
      const before = clips.at(-1);
      if (!before || run[i - 1]?.of !== of) {
        clips.push(p);
        continue;
      }
      const c = whole[of] as C;
      const heard = { from: before.heard.from, to: p.heard.to };
      // The sound each reads past its cut, or all of the joined clip's after the first would be silent.
      const end = (p.sound ?? p).to;
      const sound = before.sound && { sound: { ...before.sound, to: end } };
      const shown = before.shown && p.shown && { from: before.shown.from, to: p.shown.to };
      const rest = { to: p.to, shown, frames: before.frames + p.frames, heard };
      const joined = { ...before, ...sound, ...rest };
      clips[clips.length - 1] = joined.at === c.at && joined.frames === c.frames ? c : joined;
    }
    return { clips, first };
  });
}

/**
 * Reads the frame each piece off a grid opens at, the one on screen at its
 * start (#1036), into `held`. Only for a segment about to be drawn: the source
 * and that start, both in its key, settle it. False if one can't be found:
 * drawn from the next frame instead, the piece would be kept under that key.
 * Reads where the file's sound frames are too, into `soundFrames` (#1148), and
 * is false if that fails: the piece would be kept with a jump at its join.
 */
export async function readHeld(
  pieces: Pick<Shaped, "from" | "path" | "piece" | "held" | "soundFrames">[],
  path: string,
): Promise<boolean> {
  for (const c of pieces) {
    if (!c.piece) continue;
    const file = c.path ?? path;
    const { zero, audio } = await probe(file, { grid: false });
    if (audio) {
      const frames = await soundFrames(file, zero).catch(() => null);
      if (frames === null) return false;
      c.soundFrames = frames;
    }
    if (!("held" in c) || c.held !== undefined) continue;
    c.held = await heldFrom(file, c.from, zero);
    // One from after its start isn't on screen there: the picture starts late (#879).
    if (c.held === undefined || c.held > c.from + ON_TIME) return false;
  }
  return true;
}
