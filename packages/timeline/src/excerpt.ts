import { resolve } from "node:path";
import { apply, type Clip, type Insert, lengthOf, type Project, starts } from "./index.ts";
import { rebase } from "./tied.ts";
import { framing } from "./types.ts";

/**
 * A project cut down to one moment of its finished video, for a picture of
 * what the render draws there (#608): a text moved, a clip zoomed, an
 * overlay's box. The clip on screen is trimmed to that moment, in a transition
 * the ones before it too, what's laid over them then stays, timed from it, and
 * the sound goes.
 */

type Laid = { clip?: string; from: number; to: number; trimmed?: number };

/**
 * What the render counts in: its frames a second, each clip's place in them (the engine's `place`),
 * and by a clip's id, where its file's frames are when they're evenly spaced.
 */
export type Clock = {
  fps: number;
  places: { at: number; frames: number }[];
  grids?: Map<string, { rate: number; start: number }>;
};

/** A stretch of a clip, in frames of the finished video from the clip's first, the end not in it. */
type Stretch = [from: number, to: number];
type Effect = NonNullable<Clip["effects"]>[number];

/** The effects that play a clip's frames at other times: what they're given to show `[a, b]` of its `n`. */
const RETIMED: Record<string, (n: number, at: Stretch) => Stretch> = {
  freeze: (_, [a, b]) => [0, b - a],
  reverse: (n, [a, b]) => [n - b, n - a],
};

/**
 * The stretch that a clip of `n` frames plays at `at`, before its effects, and the one each of
 * them is on then: they run in order, so one before a `reverse` is on the mirrored stretch and one
 * after it isn't. `seen` is which of its frames is shown as its frame `on`.
 */
function played(c: Clip, at: Stretch, on: number, n: number) {
  let source = at;
  let seen = on;
  const each = (c.effects ?? []).toReversed().map((e) => {
    const mine = source;
    source = RETIMED[e.name]?.(n, mine) ?? mine;
    if (e.name === "freeze") seen = 0;
    if (e.name === "reverse") seen = n - 1 - seen;
    return mine;
  });
  return { source, each: each.toReversed(), seen };
}

/**
 * Where `at` of `c` is in its file, by its time alone, or from `from` on: up to the clip's end,
 * and `more` of a frame past its own. Up to half a frame more or less, it lasts as many frames.
 */
function inFile(
  c: Clip,
  [a, b]: Stretch,
  fps: number,
  from = c.from + (a / fps) * (c.speed ?? 1),
  more = 0,
) {
  const later = (frames: number) => from + (frames / fps) * (c.speed ?? 1);
  return { from, to: Math.max(Math.min(c.to, later(b - a + more)), later(b - a - 0.49)) };
}

/**
 * Where a clip that plays `at` of `c` opens its file, so that its frame `seen` is the one the
 * whole clip shows then. ffmpeg's `fps` filter shows the last of the file's frames that's nearest
 * to a time or before it, counted from the first one it's given: from another first frame,
 * footage at another rate or speed is one off.
 */
function opens(c: Clip, [a, b]: Stretch, seen: number, { fps, grids }: Clock) {
  const grid = grids?.get(c.id);
  if (!grid) return inFile(c, [a, b], fps);
  const nth = (frame: number) =>
    Math.ceil((frame + 0.5) * ((grid.rate * (c.speed ?? 1)) / fps) - 1e-6) - 1;
  // The clip's first and last frames of the file, as the engine's `stretch` has them (#1152). The
  // last is held when the clip has a frame more than that.
  const first = Math.max(0, Math.round((c.from - grid.start) * grid.rate + 1e-6));
  const end = c.to - grid.start - (0.5 * (c.speed ?? 1)) / fps;
  const last = Math.max(first, Math.floor(end * grid.rate + 1e-6));
  const shown = Math.min(first + nth(seen), last);
  const n = shown - nth(seen - a);
  // A millisecond before it, so a rounding doesn't lose it. A frame of the file is shown from half
  // a frame before its time.
  return inFile(c, [a, b], fps, Math.max(0, grid.start + n / grid.rate - 1e-3), 0.49);
}

/**
 * `c`, `n` frames long, playing only `at`, its frame `on` as the whole video has it. Its moves are
 * held there: a trim drops one still going.
 */
function showing(c: Clip, at: Stretch, on: number, n: number, clock: Clock): Clip {
  const trimmed = (s: Stretch) => {
    const { transition: _, lead: __, ...alone } = structuredClone(c);
    const p: Project = { version: 1, clips: [alone], texts: [], inserts: [], audio: [] };
    return apply(p, [{ op: "trim", id: c.id, ...inFile(c, s, clock.fps) }]).project
      .clips[0] as Clip;
  };
  const { source, each, seen } = played(c, at, on, n);
  const shown = { ...trimmed(source), ...opens(c, source, seen, clock) };
  // Each effect on its own stretch, its mask with it (#949).
  if (shown.effects) shown.effects = each.map((s, i) => trimmed(s).effects?.[i] as Effect);
  if (c.moves?.length) {
    Object.assign(shown, framing(c, seen / clock.fps));
    delete shown.moves;
  }
  return shown;
}

/**
 * The stretch of `c`, `n` frames long, that has to play for a picture of its frame `on`: `want`,
 * unless a freeze or reverse in a mask puts another moment beside this one (#1183). Then it's the
 * clip from its start, and all of it for a reverse, as the render plays it.
 * ponytail: a long clip with one takes as long as a draft of it.
 */
function needed(c: Clip, want: Stretch, on: number, n: number, fps: number) {
  const retimed = (c.effects ?? []).filter((e) => e.name in RETIMED);
  if (!retimed.some((e) => e.mask)) return { plays: want, whole: false };
  if (retimed.some((e) => e.name === "reverse")) return { plays: [0, n] as Stretch, whole: true };
  // Up to the end of a move still going, which a trim would drop.
  const move = c.moves?.find((m) => m.at > on / fps)?.at ?? 0;
  const end = Math.min(n, Math.max(want[1], Math.ceil(move * fps) + 1));
  return { plays: [0, end] as Stretch, whole: true };
}

/** The render's clock as near as `p` says it, for who can't ask the render. */
function roughly(p: Project, start: Map<string, number>): Clock {
  const fps = p.fps ?? 30;
  const frame = (t: number) => Math.round(t * fps + 1e-6);
  const places = p.clips.map((c) => {
    const at = frame(start.get(c.id) ?? 0);
    return { at, frames: Math.max(1, frame((start.get(c.id) ?? 0) + lengthOf(c)) - at) };
  });
  return { fps, places };
}

/** The effects' files (a LUT) made whole from `dir`. */
const whole = (dir: string, effects?: Record<string, unknown>[]) =>
  effects?.forEach((e) => {
    if (typeof e.file === "string") e.file = resolve(dir, e.file);
  });

/** `p`'s paths made whole from `dir`, the project file's folder, so it renders from any folder. */
export function wholePaths(p: Project, dir: string): Project {
  for (const x of [...p.clips, ...p.inserts]) {
    x.path = resolve(dir, x.path);
    whole(dir, x.effects);
  }
  for (const x of p.adjust ?? []) whole(dir, x.effects);
  for (const w of p.words ?? []) w.path = resolve(dir, w.path);
  if (p.look?.file) p.look.file = resolve(dir, p.look.file);
  return p;
}

/**
 * `p` around `at` seconds into its finished video, its paths made whole from `dir`, on the
 * render's `clock`: cut anywhere but on one of its frames, the still is of the frame beside it.
 * `from` is where the excerpt starts in the finished video and `timed` the same place on the
 * project's timeline, which a cut's frame can be a little off. `shows` is half way through its
 * frame of `at`, in seconds from its start, and `seconds` how long it plays: `seconds` from `at`
 * on, but near a clip's end, in a transition or with an effect that needs more. Undefined when no clip is on screen then.
 */
export function excerpt(
  p: Project,
  at: number,
  dir: string,
  clock: Clock = roughly(p, starts(p).at),
  seconds = 0.2,
): { project: Project; from: number; timed: number; shows: number; seconds: number } | undefined {
  const { fps, places } = clock;
  const { at: start, length: end } = starts(p);
  const startOf = (c: Clip) => start.get(c.id) ?? 0;
  const placed = p.clips.map((x, i) => ({ x, ...(places[i] as Clock["places"][number]) }));
  type On = (typeof placed)[number];
  const over = placed.at(-1);
  // The frame on screen then. The video can be a frame shorter than its timeline.
  let now = Math.floor((at + 0.002) * fps);
  if (over && at < end) now = Math.min(now, over.at + over.frames - 1);
  // In a transition two clips overlap; the later one is what's coming, as `shotAt` has it.
  const n = placed.findLastIndex((x) => now >= x.at && now < x.at + x.frames);
  const on = placed[n];
  if (!on) return undefined;
  const c = on.x;
  /** How many frames of the clip before it `i` comes in over. */
  const overlap = (i: number) => {
    const [before, x] = [placed[i - 1], placed[i] as On];
    return before && x.x.transition ? before.at + before.frames - x.at : 0;
  };
  // The clips a transition mixes then, from the frame before it starts (#1183): it plays from its
  // first frame.
  let first = n;
  let since = now;
  while (since < (placed[first] as On).at + overlap(first)) {
    since = (placed[first] as On).at - 1;
    first--;
  }
  const lasts = Math.ceil(seconds * fps - 1e-6);
  const stretches = placed.slice(first, n + 1).map((x, i, all) => {
    const into = now - x.at;
    const lap = i ? overlap(first + i) + 1 : 0;
    const to = x === on ? Math.min(x.frames, Math.max(into + lasts, lap)) : x.frames;
    // Near the clip's end the stretch ends with it, and starts that much before.
    const from = Math.max(0, all.length > 1 ? since - x.at : Math.min(into, to - lasts));
    return { ...x, into, ...needed(x.x, [from, to], into, x.frames, fps) };
  });
  const [head] = stretches as [(typeof stretches)[number]];
  // The excerpt's first frame, in the finished video's.
  const zero = head.at + head.plays[0];
  const q = structuredClone(p);
  q.audio = [];
  // Tied to another clip, it may run on into this one (#635): timed on the whole video, it stays.
  for (const x of [...q.texts, ...q.inserts, ...(q.adjust ?? [])] as Laid[]) {
    if (!x.clip || x.clip === c.id) continue;
    const s = start.get(x.clip) ?? 0;
    [x.from, x.to] = [x.from + s, x.to + s];
    delete x.clip;
  }
  // Laid in list order, the later on top: what's kept goes back where it was.
  const rank = new Map(
    [...q.texts, ...q.inserts, ...(q.adjust ?? [])].map((x, i) => [x.id, i] as const),
  );
  // Timed on the whole video, these would land elsewhere once the clips ahead are gone.
  const loose = [...q.texts, ...q.inserts, ...(q.adjust ?? [])].filter((x: Laid) => !x.clip);
  q.texts = q.texts.filter((x) => x.clip);
  q.inserts = q.inserts.filter((x) => x.clip);
  q.adjust = q.adjust?.filter((x) => x.clip);
  const at0 = q.clips[first] as Clip;
  delete at0.transition;
  delete at0.lead;
  const cut = apply(q, [
    ...q.clips.filter((_, i) => i < first || i > n).map((x) => ({ op: "remove", id: x.id })),
    // Trimmed to the moment for what's tied to it, which stays on the video's clock.
    ...stretches.map(({ x, plays }) => ({ op: "trim", id: x.id, ...inFile(x, plays, fps) })),
  ]).project;
  // The render's rate, not the one it would take from the first clip left (120 is the most a project says).
  if (fps <= 120) cut.fps = fps;
  cut.clips = cut.clips.map((x, i) => {
    const s = stretches[i] as (typeof stretches)[number];
    if (s.whole) return x;
    const { transition } = x;
    return { ...showing(s.x, s.plays, s.into, s.frames, clock), ...(transition && { transition }) };
  });
  // Each comes in on its own frame, however far between two the ones before it end.
  for (const [i, x] of cut.clips.entries()) {
    const before = cut.clips[i - 1];
    if (!before || !x.transition) continue;
    const [a, b] = [stretches[i - 1], stretches[i]] as [typeof head, typeof head];
    const alone = (b.at - Math.max(a.at, zero)) / fps;
    const duration = Math.max(0.04, lengthOf(before) - alone); // the shortest a project can say
    before.to = before.from + (alone + duration) * (before.speed ?? 1);
    x.transition = { ...x.transition, duration };
  }
  const when = startOf(head.x) + head.plays[0] / fps;
  const length = (on.at + (stretches.at(-1) as typeof head).plays[1] - zero) / fps;
  const ms = (n: number) => Math.round(n * 1000) / 1000;
  for (const x of loose as Laid[]) {
    const [f, t] = [ms(Math.max(0, x.from - when)), ms(Math.min(length, x.to - when))];
    if (t <= f) continue;
    cut.adjust ??= [];
    const list = "text" in x ? cut.texts : "path" in x ? cut.inserts : cut.adjust;
    const laid = { ...x, from: f, to: t };
    // An insert that started before the moment plays on from there, as a trim's does (#645).
    const gone = ms(when - x.from);
    if ("path" in x && gone > 0) {
      const insert = laid as Insert;
      insert.trimmed = ms((x.trimmed ?? 0) + gone);
      if (insert.box?.path?.length)
        insert.box = { ...insert.box, path: rebase(insert.box.path, gone) };
    }
    (list as Laid[]).push(laid);
  }
  for (const l of [cut.texts, cut.inserts, cut.adjust ?? []] as { id: string }[][])
    l.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  if (!cut.adjust?.length) delete cut.adjust;
  return {
    ...{ project: wholePaths(cut, dir), from: zero / fps, timed: when },
    ...{ shows: (now - zero + 0.5) / fps, seconds: length },
  };
}
