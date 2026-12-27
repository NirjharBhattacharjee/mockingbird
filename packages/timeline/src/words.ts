import { captionStyle } from "@mockingbird/captions";
import type { Change } from "./changes.ts";
import { CAPTIONS_Y, type Captions, CUE_BREAKS, type Insert } from "./index.ts";

/**
 * The words for one kind of change (where a thing moved in the picture, when it now
 * starts, what the captions now do) and a version's heading, which sums its changes up.
 */

export const secs = (n: number) => `${Number(Math.abs(n).toFixed(2))}s`;

type Timed = { from?: number; to?: number; at?: number };

/** Where a text is in the picture, how big and in which font: said in words, never as numbers. */
export type Placed = { y?: number; x?: number; size?: number; font?: string };

/**
 * "moved up 10% of the picture", or "moved up 10% and left 5% of the picture" for a
 * text's or the captions' place, or nothing when it's where it was.
 */
export function raised(a: Placed, b: Placed): string | undefined {
  const way = (was: number, now: number, less: string, more: string) =>
    was === now
      ? ""
      : `${now < was ? less : more} ${Math.max(1, Math.round(Math.abs(now - was) * 100))}%`;
  const ways = [
    way(a.y ?? CAPTIONS_Y, b.y ?? CAPTIONS_Y, "up", "down"),
    way(a.x ?? 0.5, b.x ?? 0.5, "left", "right"),
  ].filter(Boolean);
  return ways.length ? `moved ${ways.join(" and ")} of the picture` : undefined;
}

/** "made bigger" or "made smaller" for a text's `size`, or nothing when it's the size it was. */
export function sized(a: Placed, b: Placed): string | undefined {
  const [was, now] = [a.size ?? 1, b.size ?? 1];
  return was === now ? undefined : `made ${now > was ? "bigger" : "smaller"}`;
}

/** "set in Anton" for a text's `font`, or nothing when it's the font it was. */
export const fonted = (a: Placed, b: Placed): string | undefined =>
  a.font?.trim().toLowerCase() === b.font?.trim().toLowerCase()
    ? undefined
    : `set in ${b.font ?? "the captions' font"}`;

/** How an overlay's place in the picture changed, its size and where it went both said. Without a box it fills the picture. */
export function placed(a: Insert["box"], b: Insert["box"]): string | undefined {
  const A = a ?? { x: 0, y: 0, w: 1, h: 1 };
  const B = b ?? { x: 0, y: 0, w: 1, h: 1 };
  if (JSON.stringify(A.path) !== JSON.stringify(B.path))
    return B.path ? "now follows something in the picture" : "no longer follows anything";
  const said: string[] = [];
  const size = B.w * B.h - A.w * A.h;
  if (Math.abs(size) > 1e-9) said.push(size > 0 ? "made bigger" : "made smaller");
  else if (A.w !== B.w || A.h !== B.h) said.push("given a new shape");
  // Where its middle went: grown or shrunk around its middle, it hasn't moved.
  const dx = B.x + B.w / 2 - (A.x + A.w / 2);
  const dy = B.y + B.h / 2 - (A.y + A.h / 2);
  const way = [dy < -1e-9 && "up", dy > 1e-9 && "down", dx < -1e-9 && "left", dx > 1e-9 && "right"];
  const ways = way.filter(Boolean);
  if (ways.length) said.push(`moved ${ways.join(" and ")}`);
  return said.join(" and ") || undefined;
}

/** A start or end that moved, as "now ends 1s later". */
export function retimed(a: Timed, b: Timed): string | undefined {
  const said: string[] = [];
  for (const [k, word] of [
    ["from", "starts"],
    ["at", "starts"],
    ["to", "ends"],
  ] as const) {
    const [x, y] = [a[k], b[k]];
    if (x !== undefined && y !== undefined && x !== y)
      said.push(`${word} ${secs(y - x)} ${y > x ? "later" : "earlier"}`);
  }
  return said.length ? `now ${said.join(" and ")}` : undefined;
}

/** The captions' settings as they come out, a default filled in where none is set. */
function shown(c: Captions) {
  let upper = false;
  try {
    upper = captionStyle(c.style).upper;
  } catch {
    // A style the engine fills in from the look: it says nothing about capitals here.
  }
  return {
    perCue: c.perCue ?? 3,
    lit: c.lit ?? true,
    upper: c.upper ?? upper,
    maxSeconds: c.maxSeconds ?? CUE_BREAKS.maxSeconds.fallback,
    pauseSeconds: c.pauseSeconds ?? CUE_BREAKS.pauseSeconds.fallback,
  };
}

/** How the captions changed, one sentence for each thing a person would notice. */
export function captions(x: Captions, y: Captions): string[] {
  const [a, b] = [shown(x), shown(y)];
  const moved = raised(x, y);
  return [
    (x.draw === false) !== (y.draw === false) &&
      (y.draw === false ? "Captions now left to a graphic to draw" : "Captions now drawn as usual"),
    moved && `Captions ${moved}`,
    a.perCue !== b.perCue &&
      `Captions now show ${b.perCue === 1 ? "1 word" : `${b.perCue} words`} at a time`,
    a.upper !== b.upper &&
      (b.upper ? "Captions now in capitals" : "Captions no longer in capitals"),
    a.maxSeconds !== b.maxSeconds &&
      `Captions now start a new cue after at most ${secs(b.maxSeconds)}`,
    a.pauseSeconds !== b.pauseSeconds &&
      `Captions now start a new cue after a pause of ${secs(b.pauseSeconds)}`,
    a.lit !== b.lit &&
      (b.lit
        ? "Captions now light up each word as it's said"
        : "Captions no longer light up each word"),
    JSON.stringify(x.style) !== JSON.stringify(y.style) &&
      (typeof y.style === "string"
        ? `Captions now in the ${y.style} style`
        : "Captions given a new style"),
  ].filter((s): s is string => !!s);
}

/**
 * A one-line title for `changes`: the one change itself, or a sum of them all, as
 * "2 clips added, captions turned on". Each thing changed counts once however many
 * sentences it took to say.
 */
export const titleOf = (changes: Change[]) => {
  const groups = new Map<string, { noun: string; verb: string; ids: Set<string> }>();
  for (const c of changes) {
    const w = c.what ?? { noun: c.text, verb: "" };
    const key = `${w.noun}\n${w.verb}`;
    const g = groups.get(key) ?? { noun: w.noun, verb: w.verb, ids: new Set<string>() };
    g.ids.add(w.id ?? c.text);
    groups.set(key, g);
  }
  const parts = [...groups.values()].map(({ noun, verb, ids }) => {
    const n = ids.size;
    // A noun that's already plural (captions, clips) isn't counted.
    const many = n > 1 && !noun.endsWith("s");
    return [many ? `${n} ${noun}s` : noun, verb].filter(Boolean).join(" ");
  });
  const one = changes.length === 1 ? changes[0]?.text : undefined;
  const all = one ?? (parts.join(", ") || "No changes");
  const head = all.charAt(0).toUpperCase() + all.slice(1);
  return head.length > 72 ? `${head.slice(0, 71)}…` : head;
};
