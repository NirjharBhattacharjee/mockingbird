import {
  type Area,
  attached,
  type Clip,
  drop,
  fail,
  type Insert,
  ms,
  type Obj,
  type Project,
  stretched,
} from "./index.ts";

/**
 * What a trim or a split does to what's tied to a clip: its masks, and the
 * texts, overlays, adjustment layers and sounds laid over it.
 */

type PathPoint = { at: number; x: number; y: number };

/** `path` with its first `cut` seconds gone: the point it had reached then, at 0, and the rest moved up. */
export function rebase(path: PathPoint[], cut: number): PathPoint[] {
  const next = path.findIndex((q) => q.at > cut);
  if (next < 0) return [{ ...(path.at(-1) as PathPoint), at: 0 }];
  const rest = path.slice(next).map((q) => ({ ...q, at: ms(q.at - cut) }));
  const a = path[next - 1];
  // Not started by then: it's held at its first point until it does, so it only moves up.
  if (!a) return rest;
  const b = path[next] as PathPoint;
  const k = (cut - a.at) / (b.at - a.at);
  return [{ at: 0, x: ms(a.x + (b.x - a.x) * k), y: ms(a.y + (b.y - a.y) * k) }, ...rest];
}

/**
 * Clip `c`'s masks kept to the part of it from `a` to `b` (0-1 of its old
 * length), `cut` source seconds now gone from its start (less than 0 when
 * it grew there). A tracked path moves with the picture; a box moving to
 * `end` starts and ends where it was at `a` and `b`, so a split or trim
 * doesn't replay the whole move (#257).
 */
export function cutMasks(c: Clip, a: number, b: number, cut: number) {
  if (!c.effects?.some((e) => (e as Obj).mask)) return;
  c.effects = c.effects.map((e) => {
    const m = (e as Obj).mask as Obj | undefined;
    if (!m) return e;
    const next: Obj = { ...m };
    const path = m.path as PathPoint[] | undefined;
    if (path?.length && cut > 0) next.path = rebase(path, cut);
    if (path?.length && cut < 0) next.path = path.map((q) => ({ ...q, at: ms(q.at - cut) }));
    const end = m.end as { x: number; y: number; w: number; h: number } | undefined;
    if (end) {
      const from = {
        x: (m.x as number) ?? 0,
        y: (m.y as number) ?? 0,
        w: (m.w as number) ?? 1,
        h: (m.h as number) ?? 1,
      };
      const at = (f: number) => {
        const k = Math.min(1, Math.max(0, f));
        return {
          x: ms(from.x + (end.x - from.x) * k),
          y: ms(from.y + (end.y - from.y) * k),
          w: ms(from.w + (end.w - from.w) * k),
          h: ms(from.h + (end.h - from.h) * k),
        };
      };
      Object.assign(next, at(a), { end: at(b) });
    }
    return { ...e, mask: next } as typeof e;
  });
}

/**
 * Moves what's on `clip` by `by` seconds (a trim off its start moves it
 * earlier), so it stays on the same picture. Anything that then starts
 * before the clip is pulled to its start, keeping in `trimmed` (a sound's
 * `skip`) how much of it that hid, and anything that ends before it is
 * removed, since what it was on is gone.
 */
export function shift(p: Project, clip: string, by: number, notes: string[]) {
  const gone = new Set<string>();
  for (const t of stretched(p)) {
    if (t.clip !== clip) continue;
    // Where it starts counting what an earlier trim took: before the clip's start, then.
    const at = ms(t.from - (t.trimmed ?? 0) + by);
    const held = Math.max(0, -at);
    t.to = ms(t.to + by);
    if (t.to <= 0) gone.add(t.id);
    // A trim into a tracked insert takes the start of its path too, so it carries on from there;
    // one back out gives it that time again, held at the path's first point.
    const path = "box" in t ? (t as Insert).box?.path : undefined;
    const more = held - (t.trimmed ?? 0);
    if (more && path?.length) {
      const moved =
        more > 0 ? rebase(path, more) : path.map((q) => ({ ...q, at: ms(q.at - more) }));
      (t as Insert).box = { ...((t as Insert).box as Area), path: moved };
    }
    t.from = Math.max(0, at);
    // Kept, so trimming the clip's start back out gives back what this one lost (#569).
    if (held) t.trimmed = held;
    else delete t.trimmed;
  }
  // A sound that started on what's gone starts at the clip's start, that far into its file (#612).
  for (const s of p.audio) {
    if (s.clip !== clip) continue;
    const at = ms(s.at - (s.skip ?? 0) + by);
    s.at = Math.max(0, at);
    if (at < 0) s.skip = -at;
    else delete s.skip;
  }
  if (!gone.size) return;
  drop(p, gone);
  notes.push(`removed ${[...gone].join(", ")}: what they were on was cut`);
}

/**
 * Takes away what's on `clip` that starts at or after `length` seconds into
 * it: a trim off its end cut away the picture it was on.
 */
export function dropPast(p: Project, clip: string, length: number, notes: string[]) {
  const gone = new Set(
    attached(p)
      .filter((t) => t.clip === clip && ("at" in t ? t.at : t.from) >= length)
      .map((t) => t.id),
  );
  if (!gone.size) return;
  drop(p, gone);
  notes.push(`removed ${[...gone].join(", ")}: what they were on was cut`);
}

/** What's on clip `from` and starts `shift` seconds in or later moves to `to`, the second half of a split. */
export function carry(p: Project, from: string, to: string, shift: number) {
  for (const t of stretched(p)) {
    if (t.clip === from && t.from >= shift) {
      Object.assign(t, { clip: to, from: ms(t.from - shift), to: ms(t.to - shift) });
    }
  }
  for (const s of p.audio) {
    if (s.clip === from && s.at >= shift) Object.assign(s, { clip: to, at: ms(s.at - shift) });
  }
}

/**
 * What only a trim writes, `trimmed` and a sound's `skip`: `add` and `set`
 * refuse it (`verb`), and a start set anew on `item` forgets it, so a trim
 * back out gives nothing back (#569, #612).
 */
export function kept(fields: Obj, what: string, verb: string, item?: Obj) {
  for (const k of ["trimmed", "skip"]) {
    if (k in fields) fail(`${what}: ${k} is kept by trims, not ${verb}`);
  }
  if (item && ("from" in fields || "at" in fields || "clip" in fields)) {
    delete item.trimmed;
    delete item.skip;
  }
}
