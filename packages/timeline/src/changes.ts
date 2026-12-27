import { basename } from "node:path";
import { fields, val } from "./fields.ts";
import { fixChanges } from "./fixes.ts";
import { check, type Insert, lengthOf, type Project, starts } from "./index.ts";
import { captions, fonted, type Placed, placed, raised, retimed, secs, sized } from "./words.ts";

export { titleOf } from "./words.ts";

/**
 * What changed between two versions of a project, in plain words, with the
 * source frame that shows each change before and after (#370).
 */

/**
 * A source frame: `t` seconds into the file at `path` (relative to the project), and where it
 * is in the finished video, `at`, when that's known: a picture of the composed video is drawn
 * there (#608).
 */
export type Shot = { path: string; t: number; at?: number };
/**
 * One change in plain words, with the frame it shows before and after. `what` is the kind of
 * change, as a version's heading counts them ("2 clips added"): what was changed, which one, and
 * what was done to it.
 */
export type Change = {
  text: string;
  before?: Shot;
  after?: Shot;
  what?: { noun: string; id?: string; verb: string };
  /** A file's change by its status (#686): the page marks it added or removed; "changed" for the rest. */
  status?: "added" | "removed" | "changed";
  /** The project file it's in, from the project's top folder: the versions package sets it. */
  file?: string;
  /** A clip's grade effect before and after, for a change that graded it (#568); absent where it has none. */
  grade?: { before?: Effect; after?: Effect };
};

type Effect = { name: string } & Record<string, unknown>;
/** The grade that's the clip's own: its first with no mask, or its first. One with a mask after that is a window over it. */
export function mainGrade<E extends { name: string }>(c: { effects?: E[] }): E | undefined {
  const grades = c.effects?.filter((e) => e.name === "grade");
  return grades?.find((e) => !("mask" in e && e.mask)) ?? grades?.[0];
}
const others = (c: { effects?: Effect[] }) =>
  JSON.stringify(c.effects?.filter((e) => e !== mainGrade(c)) ?? []);

const EMPTY: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };

/** `m:ss.s` in the finished video. */
export const at = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** The source frame on screen `t` seconds into `p`'s finished video. */
export function shotAt(p: Project, t: number): Shot | undefined {
  const { at: start } = starts(p);
  let shot: Shot | undefined;
  for (const c of p.clips) {
    const s = start.get(c.id) ?? 0;
    // In a transition two clips overlap; the later one is what's coming.
    if (t >= s - 1e-6 && t < s + lengthOf(c))
      shot = { path: c.path, t: c.from + (t - s) * (c.speed ?? 1), at: t };
  }
  return shot;
}

const byId = <T extends { id: string }>(list: T[] = []) => new Map(list.map((x) => [x.id, x]));

function clips(a: Project, b: Project, out: Change[], base?: string) {
  const sa = starts(a).at;
  const sb = starts(b).at;
  const old = byId(a.clips);
  // A clip is named by its place in the video as it is after the change, with its file: its id
  // is the project file's, not the user's. A removed clip has no place left, so it says the
  // one it had.
  const place = (p: Project, id: string) => p.clips.findIndex((c) => c.id === id) + 1;
  const nth = (p: Project, id: string) => `Clip ${place(p, id)}`;
  const named = (c: { id: string; path: string }) => `${nth(b, c.id)} (${basename(c.path)})`;
  // A split leaves a clip ending where a new clip of the same file picks up, at its old end.
  const halves = new Map<string, string>();
  b.clips.forEach((c, i) => {
    const was = old.get(c.id);
    const next = b.clips[i + 1];
    if (was && next && !old.has(next.id) && next.path === c.path)
      if (c.to < was.to && next.from === c.to && next.to === was.to) halves.set(c.id, next.id);
  });
  const seconds = new Set(halves.values());
  for (const c of b.clips) {
    const was = old.get(c.id);
    const after = { path: c.path, t: c.from, at: sb.get(c.id) };
    if (seconds.has(c.id)) continue;
    if (!was) {
      out.push({
        text: `${nth(b, c.id)} added at ${at(sb.get(c.id) ?? 0)} (${basename(c.path)}, ${secs(c.from)} to ${secs(c.to)})`,
        after,
        what: { noun: "clip", id: c.id, verb: "added" },
      });
      continue;
    }
    const half = halves.get(c.id);
    if (half) {
      const cut = { path: c.path, t: c.to };
      out.push({
        text: `${named(c)} split in two at ${at(sb.get(half) ?? 0)}`,
        before: cut,
        after: cut,
        what: { noun: "clip", id: c.id, verb: "split" },
      });
    }
    const before = { path: was.path, t: was.from, at: sa.get(c.id) };
    const trims: string[] = [];
    if (c.from !== was.from)
      trims.push(`starts ${secs(c.from - was.from)} ${c.from > was.from ? "later" : "earlier"}`);
    // A split shortens the first half by design; only a moved start is still news.
    if (c.to !== was.to && !half)
      trims.push(`ends ${secs(c.to - was.to)} ${c.to > was.to ? "later" : "earlier"}`);
    if (trims.length) {
      const d = lengthOf(half ? { ...c, to: was.to } : c) - lengthOf(was);
      const end = c.from === was.from; // only the end moved: show the end
      out.push({
        text: `${named(c)} trimmed ${secs(d)} ${d < 0 ? "shorter" : "longer"}: ${trims.join(", ")}`,
        before: end ? { path: was.path, t: Math.max(was.from, was.to - 0.1) } : before,
        after: end ? { path: c.path, t: Math.max(c.from, c.to - 0.1) } : after,
        what: { noun: "clip", id: c.id, verb: "trimmed" },
      });
    }
    // A grade made by hand is said as one, with its pictures graded (#568).
    const [g0, g1] = [mainGrade(was), mainGrade(c)];
    const graded = JSON.stringify(g0) !== JSON.stringify(g1);
    if (graded)
      out.push({
        text: `${named(c)} at ${at(sb.get(c.id) ?? 0)} ${!g0 ? "graded" : g1 ? "grade changed" : "grade taken off"}`,
        before,
        after,
        what: { noun: "clip", id: c.id, verb: "graded" },
        grade: { ...(g0 && { before: g0 }), ...(g1 && { after: g1 }) },
      });
    const only = graded && others(was) === others(c);
    const rest = fields(was, c, ["id", "from", "to", ...(only ? ["effects"] : [])], base);
    if (rest)
      out.push({
        text: `${named(c)} at ${at(sb.get(c.id) ?? 0)} changed: ${rest}`,
        before,
        after,
        what: { noun: "clip", id: c.id, verb: "changed" },
      });
  }
  for (const c of a.clips) {
    if (!sb.has(c.id)) {
      out.push({
        text: `Clip removed (was clip ${place(a, c.id)} at ${at(sa.get(c.id) ?? 0)}, ${basename(c.path)})`,
        before: { path: c.path, t: c.from },
        what: { noun: "clip", id: c.id, verb: "removed" },
      });
    }
  }
  const kept = (p: Project, other: Map<string, number>) =>
    p.clips.filter((c) => other.has(c.id)).map((c) => c.id);
  const order = kept(b, sa);
  const prev = kept(a, sb);
  if (order.join() === prev.join()) return;
  // One clip taken out of both leaves the same order: that's the clip that moved.
  const without = (ids: string[], id: string) => ids.filter((x) => x !== id).join();
  const moved = b.clips.find((c) => sa.has(c.id) && without(order, c.id) === without(prev, c.id));
  if (moved) {
    const way = order.indexOf(moved.id) < prev.indexOf(moved.id) ? "earlier" : "later";
    out.push({
      text: `${named(moved)} moved ${way} (was clip ${place(a, moved.id)})`,
      after: { path: moved.path, t: moved.from },
      what: { noun: "clip", id: moved.id, verb: "moved" },
    });
  } else {
    const were = order.map((id) => place(a, id)).join(", ");
    out.push({
      text: `Clips put in a new order (they were clips ${were})`,
      what: { noun: "clips", verb: "put in a new order" },
    });
  }
}

type Timed = { id: string; clip?: string; from?: number; to?: number; at?: number } & Placed;
const KINDS = { texts: "text", inserts: "", audio: "sound", adjust: "adjustment layer" } as const;

/** What a thing laid over the video is called: a picture, a motion graphic (`.html`), or a video on top of the edit. */
const kindOf = (key: keyof typeof KINDS, x: Record<string, unknown>) =>
  KINDS[key] ||
  (/\.(png|jpe?g|gif|webp|avif|hei[cf]|svg|bmp|tiff?)$/i.test(String(x.path))
    ? "picture"
    : /\.html?$/i.test(String(x.path))
      ? "graphic"
      : "overlay");

/** Where an item starts in the finished video, by where its clips do (`starts`). */
const when = (clips: Map<string, number>, x: Timed) =>
  (x.clip ? (clips.get(x.clip) ?? 0) : 0) + (x.from ?? x.at ?? 0);

function label(x: Record<string, unknown>): string {
  if (typeof x.text === "string") return `"${x.text}"`;
  if (typeof x.path === "string") return basename(x.path);
  if (Array.isArray(x.effects))
    return x.effects.map((e) => (e as { name: string }).name).join(" + ");
  return x.generator ? "music" : "";
}

function items(a: Project, b: Project, out: Change[], base?: string) {
  // Worked out once, not for each text (#943).
  const sa = starts(a).at;
  const sb = starts(b).at;
  for (const key of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
    const old = byId(a[key] as Timed[]);
    const now = byId(b[key] as Timed[]);
    const named = (x: Timed) => {
      const kind = kindOf(key, x as Record<string, unknown>);
      return { kind, name: `${kind} ${label(x as Record<string, unknown>)}`.trim() };
    };
    for (const [id, x] of now) {
      const was = old.get(id);
      const t = when(sb, x);
      const { kind, name } = named(x);
      if (!was) {
        out.push({
          text: `${name} added at ${at(t)}`,
          after: shotAt(b, t),
          what: { noun: kind, id, verb: "added" },
        });
        continue;
      }
      // The clip it's tied to is said by place, and only when it's another clip. Where it
      // is in the picture and when it starts and ends are said in words, never as numbers.
      const tied = (p: Project, id?: string) =>
        id === undefined ? undefined : p.clips.findIndex((c) => c.id === id) + 1;
      const [was1, now1] = [tied(a, was.clip), tied(b, x.clip)];
      const A = was as Record<string, unknown>;
      const B = x as Record<string, unknown>;
      const diff = fields(
        A,
        B,
        [
          ...["id", "y", "x", "size", "font", "box"],
          ...["from", "to", "trimmed", "at", "skip", "clip", "text"],
        ],
        base,
      );
      const said = [
        key === "texts" && raised(was, x),
        key === "texts" && sized(was, x),
        key === "texts" && fonted(was, x),
        key === "inserts" && placed((was as Insert).box, (x as Insert).box),
        was.clip !== x.clip && (now1 ? `now goes with clip ${now1}` : "no longer goes with a clip"),
        retimed(was, x),
        A.text !== B.text && typeof B.text === "string" && `now reads "${B.text}"`,
        diff && `changed: ${diff}`,
      ];
      for (const what of said) {
        if (!what) continue;
        // A text that now reads otherwise is named by what it read.
        const shown = what.startsWith("now reads") ? named(was).name : name;
        out.push({
          text: `${shown} at ${at(t)} ${what}${was1 && what.startsWith("now goes") ? ` (was clip ${was1})` : ""}`,
          before: shotAt(a, when(sa, was)),
          after: shotAt(b, t),
          what: { noun: kind, id, verb: "changed" },
        });
      }
    }
    for (const [id, x] of old) {
      if (!now.has(id)) {
        const t = when(sa, x);
        const { kind, name } = named(x);
        out.push({
          text: `${name} removed (was at ${at(t)})`,
          before: shotAt(a, t),
          what: { noun: kind, id, verb: "removed" },
        });
      }
    }
  }
}

/**
 * What changed from project `a` to `b`, in plain words. `base` is the project
 * file's folder from the project's top one, when known.
 */
export function describe(a: Project | undefined, b: Project | undefined, base?: string): Change[] {
  const A = a ?? EMPTY;
  const B = b ?? EMPTY;
  const out: Change[] = [];
  clips(A, B, out, base);
  items(A, B, out, base);
  for (const { text, shot, what } of fixChanges(A.words, B.words))
    out.push({ text, before: shot, after: shot, what });
  for (const key of [
    "size",
    "fps",
    "split",
    "captions",
    "level",
    "loudness",
    "ducking",
    "look",
    "tried",
    "transcription",
  ] as const) {
    // Loosely typed: each key is compared the same way, as an object or a value.
    const x = A[key] as Record<string, unknown> | undefined;
    const y = B[key] as Record<string, unknown> | undefined;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (key === "tried") out.push({ text: "ideas tried noted" });
    else if (key === "captions") {
      const what = { noun: "captions", verb: "changed" };
      if (!x || !y)
        out.push({
          text: x ? "Captions turned off" : "Captions turned on",
          what: { ...what, verb: x ? "turned off" : "turned on" },
        });
      else for (const text of captions(x, y)) out.push({ text, what });
    } else if (key === "look") {
      const verb = y?.approved ? "approved" : y?.skipped ? "skipped" : "changed";
      out.push({
        text: verb === "changed" ? `look: ${fields(x ?? {}, y ?? {})}` : `look ${verb}`,
        what: { noun: "look", verb },
      });
    } else if (typeof (x ?? y) === "object")
      out.push({ text: `${key}: ${fields(x ?? {}, y ?? {})}` });
    else out.push({ text: `${key} ${val(x)} → ${val(y)}` });
  }
  // Every sentence starts with a capital, whichever branch wrote it.
  for (const c of out) c.text = c.text.charAt(0).toUpperCase() + c.text.slice(1);
  return out;
}

/** The project in `text`, or undefined when it isn't one (another kind of file, or none). */
export const read = (text: string | undefined): Project | undefined => {
  if (text === undefined) return;
  try {
    return check(JSON.parse(text), []);
  } catch {
    return;
  }
};
