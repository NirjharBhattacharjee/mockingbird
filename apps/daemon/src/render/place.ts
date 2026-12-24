import { parseSrt, toSrt } from "@mockingbird/captions";
import { lengthOf } from "@mockingbird/timeline";
import { frameAt, timeline } from "./camera.ts";
import type { Shaped } from "./types.ts";

/** A clip's place in the finished video, in frames: `at` and `frames` its picture's, `heard` its sound's first and end. */
export type Placed = { at: number; frames: number; heard: { from: number; to: number } };

/** How far around a fixed point there's no other, in milliseconds. */
const APART = 20_000;

/** A whole number stirred into another, the same on every computer: MurmurHash3's last step. */
function stirred(n: number): number {
  let h = n | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The cuts that are fixed points (#1089), as the numbers of the clips they
 * start: each comes after the clip whose length, in whole milliseconds and
 * stirred, is the smallest of those that end within APART of it. So which
 * cuts they are depends on the lengths of the clips near them and on nothing
 * else, and a clip taken out moves none but those beside it. Clips all as
 * long as each other have none. The first clip always is one.
 */
function fixed(clips: Shaped[]): number[] {
  // A hair's leeway: on a draft's proxy a length of half a millisecond (speed 2) comes out a hair shorter.
  const lengths = clips.map((c) => Math.round(lengthOf(c) * 1000 + 1e-6));
  const order = lengths.map(stirred);
  let end = 0;
  const ends = lengths.map((l) => (end += l));
  const least = (i: number, step: 1 | -1) => {
    for (let k = i + step; k >= 0 && k < clips.length; k += step) {
      if (Math.abs((ends[k] as number) - (ends[i] as number)) >= APART) return true;
      if ((order[k] as number) <= (order[i] as number)) return false;
    }
    return true;
  };
  return clips.flatMap((c, i) =>
    !i || (!c.transition && least(i - 1, -1) && least(i - 1, 1)) ? [i] : [],
  );
}

/**
 * The frame each time of the finished video goes on, by `fps`: a fixed point
 * on the one nearest it, and what's between two on the one nearest its time
 * from the first of them (#1089). The two can then be a frame further apart
 * or closer than that makes them. One clip between them takes that frame,
 * chosen so that no cut is more than a frame from its time on the timeline.
 */
function frames(clips: Shaped[], fps: number): (t: number) => number {
  const { starts, length } = timeline(clips);
  const points = fixed(clips);
  // From `from` on, a time is at `at` and as many frames on as it's nearest to; from `shift.from` on, one more or less.
  const runs: { from: number; at: number; shift: { from: number; by: number } }[] = [];
  let at = 0;
  for (const [n, first] of points.entries()) {
    const last = points[n + 1] ?? clips.length;
    const from = starts[first] as number;
    const times = [...starts.slice(first, last), starts[last] ?? length];
    const near = times.map((t) => at + frameAt(t - from, fps));
    const end = times.at(-1) as number;
    const by = frameAt(end, fps) - (near.at(-1) as number);
    // How late each cut is, or how early if a frame is to go. After the last that's late a frame
    // brings the rest no further than one from their times. A clip of one frame keeps it.
    const late = near.slice(0, -1).map((f, i) => ({
      i,
      late: Math.sign(by) * (f - (times[i] as number) * fps),
      spare: by > 0 || (near[i + 1] as number) - f > 1,
    }));
    const can = late.filter((c) => c.spare);
    const clip =
      can.findLast((c) => c.late > 1e-6) ??
      can.reduce<(typeof can)[number] | undefined>(
        (a, c) => (a && a.late >= c.late ? a : c),
        undefined,
      );
    const shift = by && clip ? { from: times[clip.i + 1] as number, by } : { from: end, by: 0 };
    runs.push({ from, at, shift });
    at = (near.at(-1) as number) + shift.by;
  }
  return (t) => {
    // A hair's leeway, as the times are sums.
    const run = runs.findLast((r) => r.from <= t + 1e-6) ?? (runs[0] as (typeof runs)[number]);
    return run.at + frameAt(t - run.from, fps) + (t + 1e-6 >= run.shift.from ? run.shift.by : 0);
  };
}

/**
 * `clips` with their places. Each edge is on the frame `frames` gives its
 * time, rather than each clip's length being rounded, so a cut is at most a
 * frame from its time however many clips come before it (#837). A clip gets
 * one frame at least. A J or L cut's sound has its own edges, counted from its
 * picture's so the two stay in step, and without one it has its picture's.
 * That can leave the clip before a cut like it up to a frame and a half short
 * of sound, which runs on past its end (`past`) by just that much. The clip
 * that starts there can be up to half a frame short at its other end, and
 * runs on by that at an ordinary cut.
 */
export function place<C extends Shaped>(clips: C[], fps: number): (C & Placed)[] {
  const { starts } = timeline(clips);
  const frame = frames(clips, fps);
  const placed: (C & Placed)[] = [];
  for (const [i, c] of clips.entries()) {
    const before = placed[i - 1];
    const end = before ? before.at + before.frames : 0;
    const start = starts[i] as number;
    const at = before && c.transition ? within(frame(start), before.at + 1, end) : end;
    const until = Math.max(frame(start + lengthOf(c)), at + 1, end);
    const speed = c.speed ?? 1;
    const lead = c.sound ? (c.from - c.sound.from) / speed : 0;
    const tail = c.sound ? (c.sound.to - c.to) / speed : 0;
    const from = before ? at - frameAt(lead, fps) : at;
    const to = until + frameAt(tail, fps);
    // Where nothing overlaps, one sound ends where the next starts.
    if (before && !c.transition) before.heard.to = Math.max(from, before.heard.from + 1);
    const first = before && !c.transition ? before.heard.to : from;
    placed.push({
      ...c,
      ...{ at, frames: until - at, heard: { from: first, to: Math.max(to, first + 1) } },
    });
  }
  for (const [i, c] of placed.entries()) {
    const next = placed[i + 1];
    if (!c.sound || !next || next.transition) continue;
    const source = (frames: number) => (frames / fps) * (c.speed ?? 1);
    let short = source(c.heard.to - c.heard.from) - (c.sound.to - c.sound.from);
    // At any other cut a word may be cut out right after it, so only by what its own J or L cut's
    // rounding took: how much sooner its sound starts than it's ahead of the picture.
    if (!next.sound || next.sound.from === next.from) {
      const sooner = i ? source(c.at - c.heard.from) - (c.from - c.sound.from) : 0;
      short = Math.min(short, sooner);
    }
    if (short > 1e-6) c.past = Math.round(short * 1e6) / 1e6;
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
 * What moves everything timed on the timeline with the clip it's on, which can be a frame from its
 * time there (#1089): a layer over the picture, the captions, which go by the sound a J or L cut
 * moves off it, and a sound mixed in. Only once, as a time that was moved isn't the timeline's:
 * when they're `done`, they're left as they are.
 */
export function onClips(clips: (Shaped & Placed)[], fps: number, done = false) {
  const { starts } = timeline(clips);
  /** Where a stretch of each clip starts and ends, on the timeline and in frames. */
  const seen = clips.map((c, i) => {
    const from = starts[i] as number;
    return { from, to: from + lengthOf(c), at: c.at, end: c.at + c.frames };
  });
  const heard = clips.map((c, i) => {
    const by = (t: number) => (c.sound ? (t - c.from) / (c.speed ?? 1) : 0);
    const { from, to } = seen[i] as (typeof seen)[number];
    const [start, end] = [from + by(c.sound?.from ?? c.from), to];
    const tail = c.sound ? (c.sound.to - c.to) / (c.speed ?? 1) : 0;
    return { from: start, to: end + tail, at: c.heard.from, end: c.heard.to };
  });
  /**
   * A time in frames. One on a cut, to the millisecond a project's times are rounded to, is on that
   * cut's frame: the two could round apart, and a frame of the clip under an insert would flash (#837).
   */
  const frame = (t: number, spans: typeof seen) => {
    const cut = spans.find((s) => Math.abs(s.from - t) <= 1e-3);
    if (cut) return cut.at;
    const over = spans.find((s) => Math.abs(s.to - t) <= 1e-3);
    if (over) return over.end;
    const i = Math.max(
      0,
      spans.findLastIndex((s) => s.from <= t),
    );
    const s = spans[i] as (typeof spans)[number];
    // To the millisecond too, or the same word would round another way after a cut was moved.
    const inside = (c: typeof s) => c.at + (Math.round((t - c.from) * 1000) / 1000) * fps;
    // In a transition it can be on either clip, so half way between where the two have it.
    const before = spans[i - 1];
    const both = before && t < before.to - 1e-3;
    const on = Math.round((both ? (inside(before) + inside(s)) / 2 : inside(s)) + 1e-6);
    return Math.min(on, spans[i + 1]?.at ?? on);
  };
  const on = (t: number, spans: typeof seen) => frame(t, spans) / fps;
  return {
    /** One too short to reach a frame is on one all the same, and on its own clip's. */
    layer: <T extends { from: number; to: number }>(l: T): T => {
      if (done) return l;
      let [from, to] = [frame(l.from, seen), frame(l.to, seen)];
      if (from >= to && l.from < l.to) {
        const under = seen.findLast((c) => c.from <= l.from + 1e-3);
        if (under && l.from < under.to) from = Math.min(from, under.end - 1);
        to = from + 1;
      }
      return { ...l, from: from / fps, to: to / fps };
    },
    captions: (srt: string | undefined) =>
      done || !srt?.trim()
        ? srt
        : toSrt(
            parseSrt(srt.trim()).map((c) => ({
              ...c,
              ...{ start: on(c.start, heard), end: on(c.end, heard) },
            })),
          ),
    /** Not on a frame of its own: a sound starts between two as well. */
    sound: <T extends { at: number }>(s: T): T => {
      const under = seen.findLast((c) => c.from <= s.at + 1e-3) ?? seen[0];
      if (done || !under) return s;
      return { ...s, at: Math.max(0, s.at + under.at / fps - under.from) };
    },
  };
}
