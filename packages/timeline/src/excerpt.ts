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

type Stretch = [from: number, to: number];
type Effect = NonNullable<Clip["effects"]>[number];

/** The effects that play a clip's frames at other times: what they're given to show `[a, b]` of `c`. */
const RETIMED: Record<string, (c: Clip, at: Stretch) => Stretch> = {
  freeze: (c, [a, b]) => [c.from, c.from + b - a],
  reverse: (c, [a, b]) => [c.from + c.to - b, c.from + c.to - a],
};

/**
 * The stretch of the source that `c` shows at `at`, and the one each of its effects is on then:
 * they run in order, so one before a `reverse` is on the mirrored stretch and one after it isn't.
 * `seen` is where in the source the frame `on` seconds of it into `at` comes from.
 */
function played(c: Clip, at: Stretch, on: number, frame: number) {
  let source = at;
  let seen = at[0] + on;
  const each = (c.effects ?? []).toReversed().map((e) => {
    const mine = source;
    source = RETIMED[e.name]?.(c, mine) ?? mine;
    if (e.name === "freeze") seen = c.from;
    if (e.name === "reverse") seen = Math.max(c.from, c.from + c.to - seen - frame);
    return mine;
  });
  return { source, each: each.toReversed(), seen };
}

/**
 * `c` alone, showing at `into` seconds of it what the whole video does, for a picture of `at`, a
 * stretch of it as long as it plays. Its moves are held there: a trim drops one still going.
 */
function showing(c: Clip, at: Stretch, into: number, fps: number): Clip {
  const trimmed = ([from, to]: Stretch) => {
    const { transition: _, lead: __, ...alone } = structuredClone(c);
    const p: Project = { version: 1, clips: [alone], texts: [], inserts: [], audio: [] };
    return apply(p, [{ op: "trim", id: c.id, from, to }]).project.clips[0] as Clip;
  };
  const speed = c.speed ?? 1;
  const { source, each, seen } = played(c, at, c.from + into * speed - at[0], speed / fps);
  const shown = trimmed(source);
  // Each effect on its own stretch, its mask with it (#949).
  if (shown.effects) shown.effects = each.map((s, i) => trimmed(s).effects?.[i] as Effect);
  if (c.moves?.length) {
    Object.assign(shown, framing(c, (seen - c.from) / speed));
    delete shown.moves;
  }
  return shown;
}

/**
 * The stretch of `c` that has to play for a picture `into` seconds into it: `want`, unless a
 * freeze or reverse in a mask puts another moment beside this one (#1183). Then it's the clip from
 * its start, and all of it for a reverse, as the render plays it.
 * ponytail: a long clip with one takes as long as a draft of it.
 */
function needed(c: Clip, want: Stretch, into: number): { at: Stretch; whole: boolean } {
  const retimed = (c.effects ?? []).filter((e) => e.name in RETIMED);
  if (!retimed.some((e) => e.mask)) return { at: want, whole: false };
  if (retimed.some((e) => e.name === "reverse")) return { at: [c.from, c.to], whole: true };
  // Up to the end of a move still going, which a trim would drop.
  const move = c.moves?.find((m) => m.at > into)?.at ?? 0;
  const to = Math.min(c.to, Math.max(want[1], c.from + (move + 0.001) * (c.speed ?? 1)));
  return { at: [c.from, to], whole: true };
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
 * `p` around `at` seconds into its finished video, its paths made whole from `dir`. `from` is
 * where the excerpt starts in the finished video, so its picture of `at` is `at - from` seconds
 * in, and `seconds` how long it plays: `seconds` from `at` on, but near a clip's end, in a
 * transition or with an effect that needs more. Undefined when no clip is on screen then.
 */
export function excerpt(
  p: Project,
  at: number,
  dir: string,
  seconds = 0.2,
): { project: Project; from: number; seconds: number } | undefined {
  const start = starts(p).at;
  const startOf = (c: Clip) => start.get(c.id) ?? 0;
  // In a transition two clips overlap; the later one is what's coming, as `shotAt` has it.
  const n = p.clips.findLastIndex((x) => at >= startOf(x) - 1e-6 && at < startOf(x) + lengthOf(x));
  const c = p.clips[n];
  if (!c) return undefined;
  const into = Math.max(0, at - startOf(c));
  // The clips a transition mixes then, from just before it starts (#1183): it plays from its
  // first frame. On a frame of the video, as far as its rate is known: 5 goes into the usual ones.
  let first = n;
  let since = at;
  const grid = p.fps ?? 5;
  for (let x = c; x.transition && since < startOf(x) + x.transition.duration; ) {
    const before = p.clips[--first] as Clip;
    since = Math.max(startOf(before), Math.floor((startOf(x) - 0.02) * grid) / grid);
    x = before;
  }
  // The start of the frame that's on at `t`: from between two, footage at another rate is off by one.
  const onFrame = (t: number) => (p.fps ? Math.floor((t + 0.002) * p.fps) / p.fps : t);
  const stretches = p.clips.slice(first, n + 1).map((x, i, all) => {
    const speed = x.speed ?? 1;
    // As long as its transition at least, and to a fifth of a second: a reversed clip at another
    // speed is cut between two frames otherwise.
    const lap = i
      ? Math.ceil(Math.max(into + seconds, (x.transition?.duration ?? 0) + 0.02) * 5) / 5
      : 0;
    // Near the clip's end the stretch ends with it, and starts that much before.
    const to = x === c ? Math.min(x.to, x.from + Math.max(into + seconds, lap) * speed) : x.to;
    const from =
      all.length > 1
        ? x.from + Math.max(0, since - startOf(x)) * speed
        : Math.max(
            x.from,
            x.from +
              (onFrame(startOf(x) + Math.min(into, (to - x.from) / speed - seconds)) - startOf(x)) *
                speed,
          );
    return { x, ...needed(x, [from, to], at - startOf(x)) };
  });
  const [head] = stretches as [(typeof stretches)[number]];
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
    ...stretches.map(({ x, at: [from, to] }) => ({ op: "trim", id: x.id, from, to })),
  ]).project;
  cut.clips = cut.clips.map((x, i) => {
    const s = stretches[i] as (typeof stretches)[number];
    if (s.whole) return x;
    const { transition } = x;
    const shown = showing(s.x, s.at, Math.min(at - startOf(s.x), lengthOf(s.x)), p.fps ?? 30);
    return transition ? { ...shown, transition } : shown;
  });
  const when = startOf(head.x) + (head.at[0] - head.x.from) / (head.x.speed ?? 1);
  const last = stretches.at(-1) as typeof head;
  const length = startOf(c) + (last.at[1] - c.from) / (c.speed ?? 1) - when;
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
  return { project: wholePaths(cut, dir), from: when, seconds: length };
}
