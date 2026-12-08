import { basename } from "node:path";
import { CAPTIONS_Y, check, type Insert, lengthOf, type Project, starts } from "./index.ts";

/**
 * What changed between two versions of a project, in plain words, with the
 * source frame that shows each change before and after (#370).
 */

/** A source frame: `t` seconds into the file at `path` (relative to the project). */
export type Shot = { path: string; t: number };
/** One change in plain words, with the frame it shows before and after. */
export type Change = { text: string; before?: Shot; after?: Shot };

const EMPTY: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };

/** `m:ss.s` in the finished video. */
export const at = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const secs = (n: number) => `${Number(Math.abs(n).toFixed(2))}s`;
const val = (v: unknown) =>
  v === undefined || v === null ? "none" : typeof v === "object" ? "…" : String(v);

/** The source frame on screen `t` seconds into `p`'s finished video. */
export function shotAt(p: Project, t: number): Shot | undefined {
  const { at: start } = starts(p);
  let shot: Shot | undefined;
  for (const c of p.clips) {
    const s = start.get(c.id) ?? 0;
    // In a transition two clips overlap; the later one is what's coming.
    if (t >= s - 1e-6 && t < s + lengthOf(c))
      shot = { path: c.path, t: c.from + (t - s) * (c.speed ?? 1) };
  }
  return shot;
}

/** The fields of `a` and `b` that differ, as "zoom 1 → 1.3, moves changed". */
function fields(a: object, b: object, skip: string[] = ["id"]): string {
  const A = a as Record<string, unknown>;
  const B = b as Record<string, unknown>;
  return [...new Set([...Object.keys(A), ...Object.keys(B)])]
    .filter((k) => !skip.includes(k) && JSON.stringify(A[k]) !== JSON.stringify(B[k]))
    .map((k) =>
      typeof (A[k] ?? B[k]) === "object" ? `${k} changed` : `${k} ${val(A[k])} → ${val(B[k])}`,
    )
    .join(", ");
}

const byId = <T extends { id: string }>(list: T[] = []) => new Map(list.map((x) => [x.id, x]));

function clips(a: Project, b: Project, out: Change[]) {
  const sa = starts(a).at;
  const sb = starts(b).at;
  const old = byId(a.clips);
  // A clip is named by its place in the video as it is after the change, with its file: its id
  // is the project file's, not the user's. A removed clip has no place left, so it says the
  // one it had.
  const place = (p: Project, id: string) => p.clips.findIndex((c) => c.id === id) + 1;
  const nth = (p: Project, id: string) => `Clip ${place(p, id)}`;
  const named = (c: { id: string; path: string }) => `${nth(b, c.id)} (${basename(c.path)})`;
  for (const c of b.clips) {
    const was = old.get(c.id);
    const after = { path: c.path, t: c.from };
    if (!was) {
      out.push({
        text: `${nth(b, c.id)} added at ${at(sb.get(c.id) ?? 0)} (${basename(c.path)}, ${secs(c.from)} to ${secs(c.to)})`,
        after,
      });
      continue;
    }
    const before = { path: was.path, t: was.from };
    const trims: string[] = [];
    if (c.from !== was.from)
      trims.push(`starts ${secs(c.from - was.from)} ${c.from > was.from ? "later" : "earlier"}`);
    if (c.to !== was.to)
      trims.push(`ends ${secs(c.to - was.to)} ${c.to > was.to ? "later" : "earlier"}`);
    if (trims.length) {
      const d = lengthOf(c) - lengthOf(was);
      const end = c.from === was.from; // only the end moved: show the end
      out.push({
        text: `${named(c)} trimmed ${secs(d)} ${d < 0 ? "shorter" : "longer"}: ${trims.join(", ")}`,
        before: end ? { path: was.path, t: Math.max(was.from, was.to - 0.1) } : before,
        after: end ? { path: c.path, t: Math.max(c.from, c.to - 0.1) } : after,
      });
    }
    const rest = fields(was, c, ["id", "from", "to"]);
    if (rest)
      out.push({
        text: `${named(c)} at ${at(sb.get(c.id) ?? 0)} changed: ${rest}`,
        before,
        after,
      });
  }
  for (const c of a.clips) {
    if (!sb.has(c.id)) {
      out.push({
        text: `Clip removed (was clip ${place(a, c.id)} at ${at(sa.get(c.id) ?? 0)}, ${basename(c.path)})`,
        before: { path: c.path, t: c.from },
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
    });
  } else {
    const were = order.map((id) => place(a, id)).join(", ");
    out.push({ text: `Clips put in a new order (they were clips ${were})` });
  }
}

type Timed = { id: string; clip?: string; from?: number; at?: number; y?: number };
const KINDS = {
  texts: "Text",
  inserts: "B-roll",
  audio: "Sound",
  adjust: "Adjustment layer",
} as const;

/** Where an item starts in the finished video. */
const when = (p: Project, x: Timed) =>
  (x.clip ? (starts(p).at.get(x.clip) ?? 0) : 0) + (x.from ?? x.at ?? 0);

function label(x: Record<string, unknown>): string {
  if (typeof x.text === "string") return `"${x.text}"`;
  if (typeof x.path === "string") return basename(x.path);
  if (Array.isArray(x.effects))
    return x.effects.map((e) => (e as { name: string }).name).join(" + ");
  return x.generator ? "music" : "";
}

/** "moved up" or "moved down" for a text's or the captions' `y`, or nothing when it's where it was. */
function raised(a: { y?: number }, b: { y?: number }): string | undefined {
  const [was, now] = [a.y ?? CAPTIONS_Y, b.y ?? CAPTIONS_Y];
  return was === now ? undefined : `moved ${now < was ? "up" : "down"}`;
}

/** How an overlay's place in the picture changed. Without a box it fills the picture. */
function placed(a: Insert["box"], b: Insert["box"]): string | undefined {
  const A = a ?? { x: 0, y: 0, w: 1, h: 1 };
  const B = b ?? { x: 0, y: 0, w: 1, h: 1 };
  if (JSON.stringify(A.path) !== JSON.stringify(B.path))
    return B.path ? "now follows something in the picture" : "no longer follows anything";
  const size = B.w * B.h - A.w * A.h;
  if (Math.abs(size) > 1e-9) return size > 0 ? "made bigger" : "made smaller";
  if (A.w !== B.w || A.h !== B.h) return "given a new shape";
  return A.x !== B.x || A.y !== B.y ? "moved" : undefined;
}

function items(a: Project, b: Project, out: Change[]) {
  for (const [key, kind] of Object.entries(KINDS) as [keyof typeof KINDS, string][]) {
    const old = byId(a[key] as Timed[]);
    const now = byId(b[key] as Timed[]);
    for (const [id, x] of now) {
      const was = old.get(id);
      const t = when(b, x);
      const name = `${kind} ${label(x as Record<string, unknown>)}`.trim();
      if (!was) out.push({ text: `${name} added at ${at(t)}`, after: shotAt(b, t) });
      else {
        // The clip it's tied to is said by place, and only when it's another clip. Where it
        // is in the picture is said in words, never as numbers.
        const tied = (p: Project, id?: string) =>
          id === undefined ? undefined : p.clips.findIndex((c) => c.id === id) + 1;
        const diff = fields({ ...was, clip: tied(a, was.clip) }, { ...x, clip: tied(b, x.clip) }, [
          "id",
          "y",
          "box",
          ...(was.clip === x.clip ? ["clip"] : []),
        ]);
        const said = [
          key === "texts" && raised(was, x),
          key === "inserts" && placed((was as Insert).box, (x as Insert).box),
          diff && `changed: ${diff}`,
        ];
        for (const what of said) {
          if (!what) continue;
          out.push({
            text: `${name} at ${at(t)} ${what}`,
            before: shotAt(a, when(a, was)),
            after: shotAt(b, t),
          });
        }
      }
    }
    for (const [id, x] of old) {
      if (!now.has(id)) {
        const t = when(a, x);
        out.push({
          text: `${`${kind} ${label(x as Record<string, unknown>)}`.trim()} removed (was at ${at(t)})`,
          before: shotAt(a, t),
        });
      }
    }
  }
}

/** What changed from project `a` to `b`, in plain words. */
export function describe(a: Project | undefined, b: Project | undefined): Change[] {
  const A = a ?? EMPTY;
  const B = b ?? EMPTY;
  const out: Change[] = [];
  clips(A, B, out);
  items(A, B, out);
  for (const key of [
    "size",
    "fps",
    "split",
    "captions",
    "level",
    "look",
    "transcription",
  ] as const) {
    // Loosely typed: each key is compared the same way, as an object or a value.
    const x = A[key] as Record<string, unknown> | undefined;
    const y = B[key] as Record<string, unknown> | undefined;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (key === "captions") {
      if (!x || !y) out.push({ text: x ? "Captions turned off" : "Captions turned on" });
      else {
        const moved = raised(x, y);
        const rest = fields(x, y, ["y"]);
        if (moved) out.push({ text: `Captions ${moved}` });
        if (rest) out.push({ text: `Captions changed: ${rest}` });
      }
    } else if (key === "look") {
      out.push({
        text: y?.approved
          ? "look approved"
          : y?.skipped
            ? "look skipped"
            : `look: ${fields(x ?? {}, y ?? {})}`,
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
    return check(JSON.parse(text));
  } catch {
    return;
  }
};

/** A one-line title for `changes`: the first, and how many more. */
export const titleOf = (changes: Change[]) => {
  const first = changes[0]?.text ?? "No changes";
  const head = first.length > 72 ? `${first.slice(0, 71)}…` : first;
  return changes.length > 1 ? `${head} (+${changes.length - 1} more)` : head;
};
