import { resolve } from "node:path";
import { apply, type Clip, type Insert, lengthOf, type Project, starts } from "./index.ts";
import { rebase } from "./tied.ts";
import { framing } from "./types.ts";

/**
 * A project cut down to one moment of its finished video, for a picture of
 * what the render draws there (#608): a text moved, a clip zoomed, an
 * overlay's box. The clip on screen is trimmed to that moment, what's laid
 * over it then stays, timed from it, and the sound goes.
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
 * Whether `e` plays the clip's whole picture at another time.
 * ponytail: one with a mask isn't counted, so what's inside its mask is of the wrong moment. An
 * excerpt has one stretch of the source, and it goes to the part the effect leaves alone.
 */
const retimes = (e: Effect) => e.name in RETIMED && !e.mask;

/**
 * The stretch of the source that `c` shows at `at`, and the one each of its effects is on then:
 * they run in order, so one before a `reverse` is on the mirrored stretch and one after it isn't.
 * `last` when what's seen first is the source stretch's last frame, as a reversed clip's is.
 */
function played(c: Clip, at: Stretch): { source: Stretch; each: Stretch[]; last: boolean } {
  let source = at;
  let last = false;
  const each = (c.effects ?? []).toReversed().map((e) => {
    const on = source;
    if (!retimes(e)) return on;
    source = RETIMED[e.name]?.(c, on) ?? on;
    last = e.name === "reverse" ? !last : last && e.name !== "freeze";
    return on;
  });
  return { source, each: each.toReversed(), last };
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
 * `p` from `at` seconds into its finished video, for `seconds`, its paths made whole
 * from `dir`. `from` is where the excerpt starts in the finished video, `at` itself
 * but near a clip's end. Undefined when no clip is on screen then.
 */
export function excerpt(
  p: Project,
  at: number,
  dir: string,
  seconds = 0.2,
): { project: Project; from: number } | undefined {
  const start = starts(p).at;
  // In a transition two clips overlap; the later one is what's coming, as `shotAt` has it.
  const c = p.clips.findLast((x) => {
    const s = start.get(x.id) ?? 0;
    return at >= s - 1e-6 && at < s + lengthOf(x);
  });
  if (!c) return undefined;
  const speed = c.speed ?? 1;
  const into = Math.max(0, at - (start.get(c.id) ?? 0));
  // Near the clip's end the stretch ends with it, and starts that much before.
  const to = Math.min(c.to, c.from + (into + seconds) * speed);
  const from = Math.max(c.from, to - seconds * speed);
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
  const only = q.clips.find((x) => x.id === c.id) as (typeof q.clips)[number];
  delete only.transition;
  delete only.lead;
  const others = q.clips.filter((x) => x !== only).map((x) => ({ op: "remove", id: x.id }));
  const kept = ([from, to]: Stretch) =>
    apply(q, [...others, { op: "trim", id: c.id, from, to }]).project;
  // Trimmed to the moment for what's tied to it, which stays on the video's clock.
  const cut = kept([from, to]);
  if (c.effects?.some(retimes)) {
    // Its picture comes from elsewhere in the source (#949), its moves with it.
    const { source, each, last } = played(c, [from, to]);
    const shown = kept(source).clips[0] as Clip;
    shown.effects = each.map((at, i) => kept(at).clips[0]?.effects?.[i] as Effect);
    if (c.moves?.length) {
      // It's framed before its effects, so it's held where the frame that's seen has it: a move
      // still going then would be at the stretch's other end.
      const seen = last ? Math.max(source[0], source[1] - speed / (p.fps ?? 30)) : source[0];
      Object.assign(shown, framing(c, (seen - c.from) / speed));
      delete shown.moves;
    }
    cut.clips = [shown];
  }
  const length = (to - from) / speed;
  const when = at - into + (from - c.from) / speed;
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
  return { project: wholePaths(cut, dir), from: when };
}
