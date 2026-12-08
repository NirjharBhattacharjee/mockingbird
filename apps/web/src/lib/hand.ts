import type { Bar, HandOp } from "@mockingbird/wire";

/**
 * A change made by hand on the timeline (#384), as the edit tool's
 * operations. Pure, so each gesture's arithmetic is tested without a
 * browser. A gesture that can't be done, or would change nothing, gives no
 * operations, and the page then asks the server for nothing.
 */

/** The shortest a clip, a text or an overlay may get, in seconds of the finished video. */
export const MIN = 0.2;

export type Edge = "start" | "end";

const round = (n: number) => Math.round(n * 1000) / 1000;
const speedOf = (clip: Bar) => (clip.speed && clip.speed > 0 ? clip.speed : 1);
const originOf = (bar: Bar) => bar.origin ?? 0;
/** Where a text, an overlay or a sound starts, in seconds from its origin. */
const fromOf = (bar: Bar) => round(bar.from ?? bar.start - originOf(bar));

/**
 * A clip's edge at `seconds` in its source, held so the clip keeps MIN and
 * never starts before its source does. The source's own length isn't known
 * here, so an end past it is the server's to refuse.
 */
function held(clip: Bar, edge: Edge, seconds: number): number | undefined {
  if (clip.from === undefined || clip.to === undefined || !Number.isFinite(seconds)) return;
  const least = MIN * speedOf(clip);
  return round(
    edge === "start"
      ? Math.max(0, Math.min(seconds, clip.to - least))
      : Math.max(seconds, clip.from + least),
  );
}

/** Puts a clip's start or end at `seconds` in its source. */
export function trimTo(clip: Bar, edge: Edge, seconds: number): HandOp[] {
  const to = held(clip, edge, seconds);
  if (to === undefined || to === (edge === "start" ? clip.from : clip.to)) return [];
  return [
    edge === "start" ? { op: "trim", id: clip.id, from: to } : { op: "trim", id: clip.id, to },
  ];
}

/** Moves a clip's start or end by a drag of `by` seconds of the finished video. */
export function trimBy(clip: Bar, edge: Edge, by: number): HandOp[] {
  const was = edge === "start" ? clip.from : clip.to;
  return was === undefined ? [] : trimTo(clip, edge, was + by * speedOf(clip));
}

/** Where a clip would sit, in the finished video, while its edge is dragged by `by` seconds. */
export function dragged(clip: Bar, edge: Edge, by: number): { start: number; length: number } {
  const was = edge === "start" ? clip.from : clip.to;
  const to = was === undefined ? undefined : held(clip, edge, was + by * speedOf(clip));
  const moved = was === undefined || to === undefined ? 0 : (to - was) / speedOf(clip);
  return edge === "start"
    ? { start: clip.start + moved, length: clip.length - moved }
    : { start: clip.start, length: clip.length + moved };
}

/** Cuts a clip in two at `time` in the finished video, when that's inside it and clear of both ends. */
export function split(clip: Bar, time: number): HandOp[] {
  const into = time - clip.start;
  if (clip.from === undefined || !(into >= MIN) || !(clip.length - into >= MIN)) return [];
  return [{ op: "split", id: clip.id, at: round(clip.from + into * speedOf(clip)) }];
}

/** Moves a clip one place earlier (-1) or later (1) in the cut. */
export function move(clips: Bar[], id: string, by: -1 | 1): HandOp[] {
  const at = clips.findIndex((c) => c.id === id);
  const index = at + by;
  return at < 0 || index < 0 || index >= clips.length ? [] : [{ op: "move", id, index }];
}

export const remove = (id: string): HandOp[] => [{ op: "remove", id }];

/**
 * A text's words and when it shows, or an overlay's times. `start` and
 * `end` are seconds in the finished video, sent as seconds from the bar's
 * origin. It can't start before its origin and keeps MIN.
 */
export function show(bar: Bar, to: { text?: string; start?: number; end?: number }): HandOp[] {
  const origin = originOf(bar);
  const was = { from: fromOf(bar), to: round(bar.to ?? fromOf(bar) + bar.length) };
  let { from, to: end } = was;
  if (to.start !== undefined && Number.isFinite(to.start)) {
    from = round(Math.max(0, Math.min(to.start - origin, end - MIN)));
  }
  if (to.end !== undefined && Number.isFinite(to.end)) {
    end = round(Math.max(to.end - origin, from + MIN));
  }
  const text = to.text?.trim() && to.text !== (bar.text ?? bar.label) ? to.text : undefined;
  if (text === undefined && from === was.from && end === was.to) return [];
  return [
    {
      op: "set",
      id: bar.id,
      ...(text === undefined ? {} : { text }),
      ...(from === was.from ? {} : { from }),
      ...(end === was.to ? {} : { to: end }),
    },
  ];
}

/** Starts a sound at `start` seconds in the finished video. */
export function startSound(bar: Bar, start: number): HandOp[] {
  if (!Number.isFinite(start)) return [];
  const at = round(Math.max(0, start - originOf(bar)));
  return at === fromOf(bar) ? [] : [{ op: "set", id: bar.id, at }];
}
