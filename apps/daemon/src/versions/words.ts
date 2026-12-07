import { basename } from "node:path";
import { check, lengthOf, type Project, starts } from "@mockingbird/timeline";
import { git, show } from "./git.ts";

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
  for (const c of b.clips) {
    const was = old.get(c.id);
    const after = { path: c.path, t: c.from };
    if (!was) {
      out.push({
        text: `clip ${c.id} added at ${at(sb.get(c.id) ?? 0)} (${basename(c.path)} ${secs(c.from)}–${secs(c.to)})`,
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
        text: `clip ${c.id} trimmed ${secs(d)} ${d < 0 ? "shorter" : "longer"}: ${trims.join(", ")}`,
        before: end ? { path: was.path, t: Math.max(was.from, was.to - 0.1) } : before,
        after: end ? { path: c.path, t: Math.max(c.from, c.to - 0.1) } : after,
      });
    }
    const rest = fields(was, c, ["id", "from", "to"]);
    if (rest)
      out.push({ text: `clip ${c.id} at ${at(sb.get(c.id) ?? 0)}: ${rest}`, before, after });
  }
  for (const c of a.clips) {
    if (!sb.has(c.id)) {
      out.push({
        text: `clip ${c.id} removed (was at ${at(sa.get(c.id) ?? 0)}, ${basename(c.path)})`,
        before: { path: c.path, t: c.from },
      });
    }
  }
  const kept = (p: Project, other: Map<string, number>) =>
    p.clips.filter((c) => other.has(c.id)).map((c) => c.id);
  const order = kept(b, sa);
  if (order.join() !== kept(a, sb).join())
    out.push({ text: `clips reordered: ${order.join(", ")}` });
}

type Timed = { id: string; clip?: string; from?: number; at?: number };
const KINDS = {
  texts: "text",
  inserts: "b-roll",
  audio: "sound",
  adjust: "adjustment layer",
} as const;

/** Where an item starts in the finished video. */
const when = (p: Project, x: Timed) =>
  (x.clip ? (starts(p).at.get(x.clip) ?? 0) : 0) + (x.from ?? x.at ?? 0);

function label(x: Record<string, unknown>): string {
  if (typeof x.text === "string") return `"${x.text}"`;
  if (typeof x.path === "string") return basename(x.path);
  if (Array.isArray(x.effects))
    return x.effects.map((e) => (e as { name: string }).name).join(" + ");
  return String(x.id);
}

function items(a: Project, b: Project, out: Change[]) {
  for (const [key, kind] of Object.entries(KINDS) as [keyof typeof KINDS, string][]) {
    const old = byId(a[key] as Timed[]);
    const now = byId(b[key] as Timed[]);
    for (const [id, x] of now) {
      const was = old.get(id);
      const t = when(b, x);
      const name = `${kind} ${label(x as Record<string, unknown>)}`;
      if (!was) out.push({ text: `${name} added at ${at(t)}`, after: shotAt(b, t) });
      else {
        const diff = fields(was, x);
        const tb = when(a, was);
        if (diff)
          out.push({
            text: `${name} at ${at(t)} changed: ${diff}`,
            before: shotAt(a, tb),
            after: shotAt(b, t),
          });
      }
    }
    for (const [id, x] of old) {
      if (!now.has(id)) {
        const t = when(a, x);
        out.push({
          text: `${kind} ${label(x as Record<string, unknown>)} removed (was at ${at(t)})`,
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
      out.push({
        text: !x ? "captions turned on" : !y ? "captions turned off" : `captions: ${fields(x, y)}`,
      });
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
  return out;
}

const parse = (text: string | undefined): Project | undefined => {
  if (text === undefined) return;
  try {
    return check(JSON.parse(text));
  } catch {
    return;
  }
};

/**
 * What changed in the folder from `from` to `to` (a commit, or "" for what's
 * staged): a project file's changes in words, any other file by name.
 */
export function changesIn(dir: string, from: string, to: string): Change[] {
  const args = to
    ? ["diff", "--name-status", "--no-renames", from, to]
    : ["diff", "--cached", "--name-status", "--no-renames", from];
  const r = git(dir, args);
  if (!r.ok) throw new Error(r.err);
  const out: Change[] = [];
  for (const line of r.out.trim().split("\n").filter(Boolean)) {
    const [status, name = ""] = line.split("\t");
    const before = show(dir, from, name);
    const after = show(dir, to, name);
    const a = parse(before);
    const b = parse(after);
    if ((a || before === undefined) && (b || after === undefined) && (a || b))
      out.push(...describe(a, b));
    else
      out.push({
        text: `${name} ${status === "A" ? "added" : status === "D" ? "removed" : "changed"}`,
      });
  }
  return out;
}

/** A commit subject for `changes`: the first, and how many more. */
export const subjectOf = (changes: Change[]) => {
  const first = changes[0]?.text ?? "No changes";
  const head = first.length > 72 ? `${first.slice(0, 71)}…` : first;
  return changes.length > 1 ? `${head} (+${changes.length - 1} more)` : head;
};
