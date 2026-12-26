/**
 * How the cut lies out for an editor (#198), shared by the OTIO and FCPXML
 * writers: the main track cut to cut, items in lanes, sounds as stretches.
 */
import type { Compiled } from "./index.ts";

/** What the engine measured of a source file. */
export type Source = { seconds: number; video: boolean; audio: boolean; size: string; fps: number };

export type Placed = {
  path: string;
  /** In the finished video, after transitions take half their length off each side. */
  at: number;
  length: number;
  /** In the source. */
  from: number;
  speed: number;
  /** The transition into this clip, centred on the cut. */
  transition?: { type: string; duration: number };
  /** The transition's frames before the cut and after it, whole frames, so the cut adds up. */
  before: number;
  after: number;
  /** Its sound's stretch in the source, trimmed as the picture is; a J or L cut moves it off the picture's. */
  sound: { from: number; length: number };
};

/**
 * The main track as cut-to-cut clips: a transition's overlap is split around
 * its cut, as editors model it. The clip before the cut keeps the frames after
 * it as a handle (OTIO's out_offset) and the clip after keeps the frames before
 * it (in_offset). Each cut lands on a whole frame, so durations add up to the
 * timeline instead of each rounding on its own.
 */
export function placed(cut: Compiled, fps: number): Placed[] {
  // A transition's whole frames, the odd one before the cut.
  const split = (d = 0) => {
    const n = Math.round(d * fps);
    return [Math.ceil(n / 2) / fps, Math.floor(n / 2) / fps] as const;
  };
  const snap = (s: number) => Math.round(s * fps) / fps;
  let start = 0;
  // The sound track runs clip after clip too: its lengths from snapped running totals, like the picture's.
  let heard = 0;
  return cut.clips.map((c, i) => {
    const speed = c.speed ?? 1;
    const length = (c.to - c.from) / speed;
    const [before, after] = split(c.transition?.duration);
    const tail = split(cut.clips[i + 1]?.transition?.duration)[1];
    start = Math.max(0, start - (before + after));
    const at = snap(start + before);
    const end = snap(start + length - tail);
    const soundLength = ((c.sound?.to ?? c.to) - (c.sound?.from ?? c.from)) / speed - before - tail;
    const heardFrom = snap(heard);
    heard += soundLength;
    const p = {
      path: c.path,
      at,
      length: end - at,
      from: c.from + before * speed,
      speed,
      transition: c.transition,
      before,
      after,
      sound: {
        from: (c.sound?.from ?? c.from) + before * speed,
        length: snap(heard) - heardFrom,
      },
    };
    start += length;
    return p;
  });
}

/**
 * Items laid in lanes, each lane in time order. An item goes one lane above
 * the highest earlier item (in project order) it overlaps, so what the
 * render draws over another stays above it in the editor too.
 */
export function lanes<T extends { from: number; to: number }>(items: T[], byTime = false): T[][] {
  // Sounds add up whatever their order, so they go in the first lane free by
  // their start: a looped bed's thousands of repeats stay one lane, quickly.
  if (byTime) {
    const out: T[][] = [];
    for (const item of [...items].sort((a, b) => a.from - b.from)) {
      const lane = out.find((l) => (l.at(-1) as T).to <= item.from + 1e-6);
      if (lane) lane.push(item);
      else out.push([item]);
    }
    return out;
  }
  const lane: number[] = [];
  items.forEach((item, i) => {
    const under = items
      .slice(0, i)
      .map((e, k) => (e.from < item.to - 1e-6 && item.from < e.to - 1e-6 ? lane[k] : -1));
    lane.push(Math.max(-1, ...(under as number[])) + 1);
  });
  const out: T[][] = [];
  items.forEach((item, i) => {
    const k = lane[i] as number;
    while (out.length <= k) out.push([]);
    (out[k] as T[]).push(item);
  });
  return out.filter((l) => l.length).map((l) => l.sort((a, b) => a.from - b.from));
}

/**
 * The sounds as stretches: one plays for its file's length from its `skip` (#612), and a
 * looped one is repeated whole to the end, since neither format has a loop.
 */
export function heard(cut: Compiled, info: (path: string) => Source) {
  return cut.sounds
    .filter((s) => s.path)
    .flatMap((s) => {
      const path = s.path as string;
      const seconds = info(path).seconds;
      let k = (s.skip ?? 0) % seconds;
      const end = s.loop ? cut.length : Math.min(cut.length, s.at + seconds - (s.skip ?? 0));
      const out: { path: string; from: number; to: number; start: number; volume: number }[] = [];
      for (let t = s.at; t < end - 1e-6 && seconds > 0; t += seconds - k, k = 0)
        out.push({ path, from: t, to: Math.min(t + seconds - k, end), start: k, volume: s.volume });
      return out;
    });
}

/** `info`, with a still given a length (ffprobe says 0 or 1 frame) an editor accepts: the cut, plus
 *  the most any insert starts in and a frame for rounding, so no insert runs past it (#257). */
export const stills = (cut: Compiled, fps: number, info: (path: string) => Source) => {
  const seconds =
    cut.length + Math.max(0, ...cut.inserts.map((i) => (i.trimmed ? i.trimmed + 1 / fps : 0)));
  return (path: string): Source => {
    const s = info(path);
    // An AVIF that moves has a length of its own.
    return /\.(png|jpe?g|webp|gif|bmp|tiff?|hei[cf])$/i.test(path) ||
      (/\.avif$/i.test(path) && !s.seconds)
      ? { ...s, seconds: Math.max(s.seconds, seconds) }
      : s;
  };
};
