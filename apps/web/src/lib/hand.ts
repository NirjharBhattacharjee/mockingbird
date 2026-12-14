import type { Bar, HandOp, Timeline } from "@mockingbird/wire";

/**
 * A change made by hand on the timeline (#384), as the edit tool's
 * operations. Pure, so each gesture's arithmetic is tested without a
 * browser. A gesture that would change nothing, or can't be worked out,
 * gives no operations, and the page then asks the server for nothing.
 * While a change is saving the bar is the one from before it, so a field
 * passes `again`: its value is sent even when it matches that bar, and the
 * last value typed is the one kept (#429). A
 * number typed that can't be used gives a sentence saying why (#423),
 * never a different number in its place.
 */

/** The shortest a clip, a text or an overlay may get, in seconds of the finished video. */
export const MIN = 0.2;

export type Edge = "start" | "end";

const round = (n: number) => Math.round(n * 1000) / 1000;
const speedOf = (clip: Bar) => (clip.speed && clip.speed > 0 ? clip.speed : 1);
const originOf = (bar: Bar) => bar.origin ?? 0;
/** Where a text, an overlay or a sound starts, in seconds from its origin. */
const fromOf = (bar: Bar) => round(bar.from ?? bar.start - originOf(bar));

/** A number for a sentence: at most two decimals. */
const say = (n: number) => String(Number(n.toFixed(2)));
const STARTS_AFTER = (n: number) => `That's after it ends. Make the start ${say(n)} or earlier.`;
const ENDS_BEFORE = (n: number) => `That's before it starts. Make the end ${say(n)} or later.`;

/**
 * What's typed in a seconds field: a number, nothing when it's empty, or a
 * sentence when it isn't a number. A comma works as the decimal point, so
 * `4,5` is 4.5 (#423).
 */
export function secondsOf(typed: string): number | string | undefined {
  const n = decimal(typed);
  return Number.isNaN(n) ? "That isn't a number of seconds. Type one such as 4.5." : n;
}

/** What's typed as a number, with a comma for the decimal point: NaN when it isn't one. */
export function decimal(typed: string): number | undefined {
  const s = typed.trim().replace(",", ".");
  if (s === "") return;
  return /^-?(\d+(?:\.\d*)?|\.\d+)$/.test(s) ? Number(s) : Number.NaN;
}

/** How big a text can be, times the captions' size, as the edit tool keeps it (#461). */
export const SIZE = [0.25, 4] as const;

/**
 * A text's size as typed (#463), where 1 is the captions' size, or why it
 * can't be. A comma works as the decimal point, and nothing typed changes nothing.
 */
export function sizeTo(bar: Bar, typed: string, again = false): HandOp[] | string {
  const n = decimal(typed);
  if (n === undefined) return [];
  if (Number.isNaN(n)) return "That isn't a size. Type one such as 1.5.";
  if (n < SIZE[0] || n > SIZE[1]) {
    return "A text can be from a quarter to four times the size of the captions. Type a size from 0.25 to 4.";
  }
  const size = round(n);
  return !again && size === (bar.size ?? 1) ? [] : [{ op: "set", id: bar.id, size }];
}

/**
 * A number field's value an arrow press `by` from what's typed in it, held
 * from `min` to `max`. Undefined if that isn't a number.
 */
export function stepped(typed: string, by: number, [min, max]: readonly [number, number]) {
  const n = secondsOf(typed);
  if (typeof n !== "number") return undefined;
  return String(Math.min(max, Math.max(min, Math.round((n + by) * 10) / 10)));
}

/**
 * A clip's edge at `seconds` in its source, held so the clip keeps `least`
 * seconds of the finished video and never starts before its source does.
 * For a drag, which stops at the limit.
 */
function held(clip: Bar, edge: Edge, seconds: number, least = MIN): number | undefined {
  if (clip.from === undefined || clip.to === undefined || !Number.isFinite(seconds)) return;
  const keep = least * speedOf(clip);
  return round(
    edge === "start"
      ? Math.max(0, Math.min(seconds, clip.to - keep))
      : Math.max(seconds, clip.from + keep),
  );
}

const trim = (clip: Bar, edge: Edge, to: number | undefined, again = false): HandOp[] =>
  to === undefined || (!again && to === (edge === "start" ? clip.from : clip.to))
    ? []
    : [edge === "start" ? { op: "trim", id: clip.id, from: to } : { op: "trim", id: clip.id, to }];

/**
 * Puts a clip's start or end at `seconds` in its source, or says why it
 * can't: before the footage starts, or leaving the clip shorter than MIN.
 * The source's own length isn't known here, so an end past it is the
 * server's to refuse.
 */
export function trimTo(clip: Bar, edge: Edge, seconds: number, again = false): HandOp[] | string {
  if (clip.from === undefined || clip.to === undefined || !Number.isFinite(seconds)) return [];
  const keep = MIN * speedOf(clip);
  if (edge === "start" && seconds < 0) return "A clip can't start before its footage does.";
  if (edge === "start" && seconds > clip.to - keep) return STARTS_AFTER(clip.to - keep);
  if (edge === "end" && seconds < clip.from + keep) return ENDS_BEFORE(clip.from + keep);
  return trim(clip, edge, round(seconds), again);
}

/**
 * Moves a clip's start or end by a drag of `by` seconds of the finished
 * video. It stops where the clip would be `least` seconds long, so what's
 * left can still be seen and grabbed (#423).
 */
export function trimBy(clip: Bar, edge: Edge, by: number, least = MIN): HandOp[] {
  const was = edge === "start" ? clip.from : clip.to;
  return was === undefined
    ? []
    : trim(clip, edge, held(clip, edge, was + by * speedOf(clip), least));
}

/** Where a clip would sit, in the finished video, while its edge is dragged by `by` seconds. */
export function dragged(
  clip: Bar,
  edge: Edge,
  by: number,
  least = MIN,
): { start: number; length: number } {
  const was = edge === "start" ? clip.from : clip.to;
  const to = was === undefined ? undefined : held(clip, edge, was + by * speedOf(clip), least);
  const moved = was === undefined || to === undefined ? 0 : (to - was) / speedOf(clip);
  return edge === "start"
    ? { start: clip.start + moved, length: clip.length - moved }
    : { start: clip.start, length: clip.length + moved };
}

/**
 * Where a text or an overlay would show, in the finished video, while its
 * edge is dragged by `by` seconds (#407). It stops at its origin, at the
 * end of the video (`length`), and where it would be `least` seconds long.
 */
export function stretched(
  bar: Bar,
  edge: Edge,
  by: number,
  length: number,
  least = MIN,
): { start: number; length: number } {
  const end = bar.start + bar.length;
  if (!Number.isFinite(by)) return { start: bar.start, length: bar.length };
  if (edge === "start") {
    const start = round(Math.max(originOf(bar), Math.min(bar.start + by, end - least)));
    return { start, length: end - start };
  }
  return {
    start: bar.start,
    length: round(Math.max(bar.start + least, Math.min(end + by, length))) - bar.start,
  };
}

/** A drag of a text's or an overlay's edge by `by` seconds, as operations (#407). */
export function stretchBy(bar: Bar, edge: Edge, by: number, length: number, least = MIN): HandOp[] {
  const to = stretched(bar, edge, by, length, least);
  const ops = show(
    bar,
    edge === "start" ? { start: to.start } : { end: to.start + to.length },
    length,
  );
  return typeof ops === "string" ? [] : ops;
}

/**
 * Where a clip dragged to `time` in the finished video would go (#407): its
 * place in the cut, and where that gap is on the timeline as it is now.
 * A clip goes before every other clip whose middle is after `time`.
 */
export function slot(
  clips: Bar[],
  id: string,
  time: number,
): { index: number; at: number } | undefined {
  const others = clips.filter((c) => c.id !== id);
  if (others.length === clips.length || !Number.isFinite(time)) return;
  const index = others.filter((c) => c.start + c.length / 2 < time).length;
  const before = others[index - 1];
  return { index, at: before ? before.start + before.length : (clips[0]?.start ?? 0) };
}

/** A clip dropped at `time` in the finished video, as operations: none when its place is the same. */
export function moveTo(clips: Bar[], id: string, time: number): HandOp[] {
  const to = slot(clips, id, time);
  return !to || to.index === clips.findIndex((c) => c.id === id)
    ? []
    : [{ op: "move", id, index: to.index }];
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

/** Before a bar's origin: its clip's start, or the start of the video. */
const early = (origin: number) =>
  origin > 0
    ? `That's before the clip it's on starts, at ${say(origin)}.`
    : "That's before the video starts.";

/**
 * A text's words and when it shows, or an overlay's times, or why not.
 * `start` and `end` are seconds in the finished video, sent as seconds from
 * the bar's origin. It can't start before its origin, end past `length`
 * (the video's), or be shorter than MIN. A text can't lose its words.
 */
export function show(
  bar: Bar,
  to: { text?: string; start?: number; end?: number },
  length = Number.POSITIVE_INFINITY,
  again = false,
): HandOp[] | string {
  const origin = originOf(bar);
  const was = { from: fromOf(bar), to: round(bar.to ?? fromOf(bar) + bar.length) };
  let { from, to: end } = was;
  if (to.text !== undefined && !to.text.trim()) {
    return "A text needs words. To take it out, use Delete.";
  }
  if (to.start !== undefined && Number.isFinite(to.start)) {
    if (to.start < origin) return early(origin);
    // Compared rounded, as sent, so a drag held at the limit isn't refused by a float's last digit.
    if (round(to.start - origin) > round(end - MIN)) return STARTS_AFTER(origin + end - MIN);
    from = round(to.start - origin);
  }
  if (to.end !== undefined && Number.isFinite(to.end)) {
    if (round(to.end - origin) < round(from + MIN)) return ENDS_BEFORE(origin + from + MIN);
    if (to.end > length + 0.001) {
      return `That's past the end of the video, which is ${say(length)} seconds long.`;
    }
    end = round(to.end - origin);
  }
  const text =
    to.text !== undefined && (again || to.text !== (bar.text ?? bar.label)) ? to.text : undefined;
  const sets = {
    ...(text === undefined ? {} : { text }),
    ...(from !== was.from || (again && to.start !== undefined) ? { from } : {}),
    ...(end !== was.to || (again && to.end !== undefined) ? { to: end } : {}),
  };
  return Object.keys(sets).length === 0 ? [] : [{ op: "set", id: bar.id, ...sets }];
}

/** Starts a sound at `start` seconds in the finished video, or says why not. */
export function startSound(bar: Bar, start: number, again = false): HandOp[] | string {
  if (!Number.isFinite(start)) return [];
  if (start < originOf(bar)) return early(originOf(bar));
  const at = round(start - originOf(bar));
  return !again && at === fromOf(bar) ? [] : [{ op: "set", id: bar.id, at }];
}

/**
 * How long a timeline's rows are drawn: the video's length, or with every
 * clip gone, as far as anything left on the rows reaches, so a text or an
 * overlay can still be selected (#423). With nothing left but captions
 * that are on, a second, so their row can still be reached.
 */
export const spanOf = (tl: Timeline) =>
  tl.clips.length > 0
    ? tl.length
    : Math.max(0, ...[...tl.texts, ...tl.inserts, ...tl.sound].map((b) => b.start + b.length)) ||
      (tl.captions ? 1 : 0);
