import { lengthOf } from "@mockingbird/timeline";
import { frameAt, timeline } from "./camera.ts";
import type { Shaped } from "./types.ts";

/** A clip's place in the finished video, in frames: `at` and `frames` its picture's, `heard` its sound's first and end. */
export type Placed = { at: number; frames: number; heard: { from: number; to: number } };

/**
 * `clips` with their places. Each edge is the frame nearest its time on the
 * timeline, rather than each clip's length being rounded, so a cut is at most
 * half a frame from its time however many clips come before it (#837). A
 * clip gets one frame at least. A J or L cut's sound has its own edges, and
 * without one it has its picture's.
 */
export function place<C extends Shaped>(clips: C[], fps: number): (C & Placed)[] {
  const { starts } = timeline(clips);
  const placed: (C & Placed)[] = [];
  for (const [i, c] of clips.entries()) {
    const before = placed[i - 1];
    const end = before ? before.at + before.frames : 0;
    const start = starts[i] as number;
    const at = before && c.transition ? within(frameAt(start, fps), before.at + 1, end) : end;
    const until = Math.max(frameAt(start + lengthOf(c), fps), at + 1, end);
    const speed = c.speed ?? 1;
    const lead = c.sound ? (c.from - c.sound.from) / speed : 0;
    const tail = c.sound ? (c.sound.to - c.to) / speed : 0;
    const from = before && lead ? frameAt(start - lead, fps) : at;
    const to = tail ? frameAt(start + lengthOf(c) + tail, fps) : until;
    // Where nothing overlaps, one sound ends where the next starts.
    if (before && !c.transition) before.heard.to = Math.max(from, before.heard.from + 1);
    const first = before && !c.transition ? before.heard.to : from;
    placed.push({
      ...c,
      ...{ at, frames: until - at, heard: { from: first, to: Math.max(to, first + 1) } },
    });
  }
  return placed;
}

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** `clips` as `place` has them, unless they're a part of an edit that was placed whole. */
export const placed = <C extends Shaped>(clips: C[], fps: number): (C & Placed)[] =>
  clips.every((c) => c.at !== undefined && c.frames !== undefined && c.heard)
    ? (clips as (C & Placed)[])
    : place(clips, fps);

/** How many frames placed `clips` last. */
export const framesOf = (clips: Placed[]) => {
  const last = clips.at(-1);
  return last ? last.at + last.frames - (clips[0] as Placed).at : 0;
};

/**
 * What puts a layer's edge that's on a cut, to the millisecond a project's
 * times are rounded to, on that cut's frame. The two could round apart, and
 * a frame of the clip under an insert would flash (#837).
 */
export function onCuts(clips: (Shaped & Placed)[], fps: number) {
  const { starts } = timeline(clips);
  const cuts = clips.flatMap((c, i) => {
    const start = starts[i] as number;
    return [
      [start, c.at],
      [start + lengthOf(c), c.at + c.frames],
    ] as const;
  });
  const edge = (t: number) =>
    (cuts.find(([cut]) => Math.abs(cut - t) <= 1e-3)?.[1] ?? frameAt(t, fps)) / fps;
  return <T extends { from: number; to: number }>(layer: T): T => ({
    ...layer,
    ...{ from: edge(layer.from), to: edge(layer.to) },
  });
}
