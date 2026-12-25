import { lengthOf } from "@mockingbird/timeline";
import type { Grid } from "../inspect/probe.ts";
import type { Area, Clip } from "./types.ts";

/**
 * The stretch of the source a clip's input opens: its picture's and its sound's together, and
 * the frame on screen at its start (#846), a millisecond before it so `-ss` doesn't drop it for a rounding.
 * One of a long clip's pieces opens half a second sooner, for its sound to find its place by (#1091).
 * Before the picture's first frame it opens at 0: a seek there goes to that frame, past the sound ahead of it (#879).
 * On a grid it opens sooner for a first frame from before `from` too: see `stretch`.
 */
export const opened = (c: Clip & { piece?: boolean }) => ({
  from:
    c.held !== undefined && c.held > c.from
      ? 0
      : Math.min(
          c.from,
          Math.max(0, (c.sound?.from ?? c.from) - (c.piece ? 0.5 : 0)),
          Math.max(0, c.held === undefined ? (c.shown?.from ?? c.from) : c.held - 1e-3),
        ),
  to: Math.max(c.to, c.sound?.to ?? c.to),
});

/**
 * Each clip's start in the finished video and the video's length: a clip
 * lasts its source stretch over its speed, and one with a transition starts
 * that much before the clip ahead of it ends.
 */
export function timeline(clips: Clip[]): { starts: number[]; length: number } {
  const starts: number[] = [];
  let length = 0;
  for (const c of clips) {
    const start = Math.max(0, length - (c.transition?.duration ?? 0));
    starts.push(start);
    length = start + lengthOf(c);
  }
  return { starts, length };
}

/**
 * The frame nearest `t` seconds into the finished video: where everything
 * lands, a cut and what's laid over it alike (#837). Half way goes to the
 * later one, with a hair's leeway, so a time half a frame before frame n,
 * as `onFrames` gives, is n again.
 */
/**
 * `t` for a filter graph: to the microsecond, and 0 for what's 0 but for
 * float error, which JavaScript prints with an exponent ffmpeg rejects.
 */
export const num = (t: number) => (Math.abs(t) < 1e-6 ? "0" : String(Number(t.toFixed(6))));

export const frameAt = (t: number, fps: number) => Math.round(t * fps + 1e-6);

/**
 * The first frame of `c`'s picture on its source's grid, from 0: the one nearest its start, as a
 * copied clip has it (#1152). A cut on a frame is a time in milliseconds in a project, 1.667 for
 * frame 50 at 30 a second, and the first one from there on was frame 51.
 */
export const firstOf = ({ rate, start }: Grid, c: { from: number }) =>
  Math.max(0, frameAt(c.from - start, rate));

/** How long before a frame a file is opened for it, in seconds: a Matroska file's times are rounded to the millisecond. */
export const EARLY = 6e-4;

/**
 * The stretch of the source, on its grid, with the frames `c` shows in a video at `fps` (#1152):
 * from `firstOf` to the last that starts half a frame of the video or more before `c` ends. One
 * nearer its end is for the next shot, though the clip's place can be a frame longer than what's
 * left: that holds the last. It ends half way between two frames, where a time that was rounded
 * can't move it to the wrong side of one. It starts where the clip does, if a seek there drops
 * nothing it needs, or a hair before its first frame.
 */
export function stretch(grid: Grid, c: Clip, fps: number): { from: number; to: number } {
  const first = firstOf(grid, c);
  const on = grid.start + first / grid.rate;
  const last = Math.floor((c.to - grid.start - (0.5 * (c.speed ?? 1)) / fps) * grid.rate + 1e-6);
  const cut = (n: number) => grid.start + (n - 0.5) / grid.rate;
  return {
    from: Math.abs(on - c.from) < 1e-6 || on > c.from + 1e-3 ? c.from : Math.max(0, on - EARLY),
    to: cut(Math.max(first, last) + 1),
  };
}

/**
 * `layer`'s stretch of the finished video as the frames it covers, each edge
 * half a frame before the frame it's nearest to, which `frameAt` finds for a
 * cut too. ffmpeg's times are off by a hair (a millisecond in an .mkv), so an
 * edge right on a frame showed it or not by chance (#835). Doing it twice
 * changes nothing.
 */
export function onFrames<T extends { start: number; end: number }>(layer: T, fps: number): T {
  const edge = (t: number) => (frameAt(t, fps) - 0.5) / fps;
  return { ...layer, start: edge(layer.start), end: edge(layer.end) };
}

/**
 * The perspective filter that frames a clip with moves: each frame, a window
 * of `shape`'s width to height around the focus, made smaller by the zoom,
 * mapped onto the whole frame with sub-pixel accuracy, then scaled to
 * `shape`. Measured on a slow push: crop sizes and positions rounded to whole
 * pixels jitter (frame-to-frame change 7.6 ± 3.9 for scale and overlay, 9.0 ±
 * 2.7 for zoompan, against 3.4 ± 0.3 for a 4x supersampled reference);
 * perspective moved 3.1 ± 0.06, at the same speed (#161). The clip's time is
 * its frame number over `fps`, as perspective has no other clock, plus
 * `skip`, the seconds of it a trim hid (#645). `in` counts from 1, so frame
 * n (from 0) is at `(in-1)/fps` (#789).
 */
export function moving(clip: Clip, shape: string, fps: number, skip = 0): string {
  const [sw = 1, sh = 1] = shape.split("x").map(Number);
  const [a, b] = [sw / gcd(sw, sh), sh / gcd(sw, sh)];
  const t = skip ? `((in-1)/${fps}+${skip})` : `((in-1)/${fps})`;
  // Each value over time: eased segments, then the last value held, picked by a balanced tree
  // of if()s as along() does: one nested per move, ffmpeg stops at 100 (#903).
  const over = (pick: (s: { focus: { x: number; y: number }; zoom: number }) => number) => {
    let at = 0;
    let now = { focus: clip.focus ?? { x: 0.5, y: 0.5 }, zoom: clip.zoom ?? 1 };
    const parts: [number, string][] = [];
    for (const m of clip.moves ?? []) {
      const next = { focus: m.focus ?? now.focus, zoom: m.zoom ?? now.zoom };
      const [from, to] = [pick(now), pick(next)];
      const u = `clip((${t}-${at})/${Math.max(m.at - at, 1e-3)},0,1)`;
      const eased = m.ease === "linear" ? u : `(${u}*${u}*(3-2*${u}))`;
      parts.push([m.at, from === to ? `${from}` : `(${from}+${to - from}*${eased})`]);
      at = m.at;
      now = next;
    }
    const last: [number, string] = [at, `${pick(now)}`];
    // The value of parts lo..hi, `parts.length` being the last one held.
    const tree = (lo: number, hi: number): string => {
      if (lo === hi) return (parts[lo] ?? last)[1];
      const mid = (lo + hi) >> 1;
      const [until] = parts[mid] as [number, string];
      return `if(lt(${t},${until}),${tree(lo, mid)},${tree(mid + 1, hi)})`;
    };
    return tree(0, parts.length);
  };
  const z = over((s) => s.zoom);
  const w = `(min(W,H*${a}/${b})/${z})`;
  const h = `(min(H,W*${b}/${a})/${z})`;
  const x = `clip(${over((s) => s.focus.x)}*W-${w}/2,0,W-${w})`;
  const y = `clip(${over((s) => s.focus.y)}*H-${h}/2,0,H-${h})`;
  const corners = [
    [x, y],
    [`${x}+${w}`, y],
    [x, `${y}+${h}`],
    [`${x}+${w}`, `${y}+${h}`],
  ];
  const points = corners.flatMap(([cx, cy], i) => [`x${i}='${cx}'`, `y${i}='${cy}'`]).join(":");
  return `perspective=${points}:interpolation=linear:eval=frame,scale=${shape.replace("x", ":")},setsar=1`;
}

/** `area` of the picture, scaled and cropped to fill `w`x`h`. Even sizes, which yuv420p needs. */
export const fill = ({ x, y, w, h }: Area, size: string) =>
  `crop=w='floor(${w}*iw/2)*2':h='floor(${h}*ih/2)*2':x='${x}*iw':y='${y}*ih',` +
  `scale=${size.replace("x", ":")}:force_original_aspect_ratio=increase,crop=${size.replace("x", ":")}`;

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

/**
 * The filters that frame one clip: the widest window of `size`'s width to
 * height around its focus, made smaller by its zoom, scaled to `size`.
 */
export function frame({ focus = { x: 0.5, y: 0.5 }, zoom = 1 }: Clip, size: string) {
  const [sw = 1, sh = 1] = size.split("x").map(Number);
  const [a, b] = [sw / gcd(sw, sh), sh / gcd(sw, sh)];
  const crop =
    `crop=w='floor(min(iw,ih*${a}/${b})/${zoom}/2)*2':h='floor(min(ih,iw*${b}/${a})/${zoom}/2)*2'` +
    `:x='clip(${focus.x}*iw-ow/2,0,iw-ow)':y='clip(${focus.y}*ih-oh/2,0,ih-oh)'`;
  return `,${crop},scale=${size.replace("x", ":")},setsar=1`;
}

/**
 * ffmpeg's inputs for `clips`: the source once per clip, opened at its start
 * and read for its length. Seeking decodes only what's kept, where trimming
 * one input decodes the whole source and drifts a frame here and there (#137).
 */
export const seekClips = (path: string, clips: Clip[]) =>
  clips.flatMap((c) => {
    const { from, to } = opened(c);
    // Decoded with the hardware where there's a decoder: a minute of 4K HEVC rendered in 34.0 s against 91.1 s, frame for frame the same (#167).
    // To the microsecond, as ffmpeg reads them: a start of 3e-16 from a proxy's held frame is 0.
    // From 0 there's nothing to seek past: see `opened`.
    const seek = num(from) === "0" ? [] : ["-ss", num(from)];
    return ["-hwaccel", "auto", ...seek, "-t", num(to - from), "-i", c.path ?? path];
  });
