import { basename, resolve } from "node:path";
import { type Gaps, type Words, wordsIn } from "./cut-words.ts";
import { type Fix, heard } from "./fixes.ts";
import { lookBy } from "./look.ts";
import { ms, step } from "./ops.ts";
import { clean, type Obj } from "./read.ts";
import { placeOf, type Text } from "./text.ts";
import type {
  Adjust,
  Area,
  Captions,
  Clip,
  Effects,
  Generated,
  Insert,
  Move,
  Point,
  Project,
  Sound,
  Transition,
} from "./types.ts";
import { attached, lengthOf } from "./types.ts";

export { check } from "./check.ts";
export {
  type Gaps,
  places,
  plainWords,
  spoken,
  type Word,
  type Words,
  wordsIn,
} from "./cut-words.ts";
export { lookBy, lookGate } from "./look.ts";
export { apply, drop, findClip, ms } from "./ops.ts";
export { clean, fail, maybe, num, type Obj, obj, str } from "./read.ts";
export { CAPTIONS_Y, TEXT_SIZE, type Text } from "./text.ts";
export {
  type Adjust,
  type Area,
  attached,
  type Captions,
  type Clip,
  framing,
  type Insert,
  lengthOf,
  type Move,
  type Point,
  type Project,
  type ProjectLook,
  type Sound,
  stretched,
  TRANSITIONS,
  type Transition,
} from "./types.ts";

/**
 * Each clip's start in the finished video: a clip lasts its source stretch
 * over its speed, and one with a transition starts that much before the
 * clip ahead of it ends.
 */
export function clipStarts(
  clips: { from: number; to: number; speed?: number; transition?: { duration: number } }[],
): number[] {
  const out: number[] = [];
  let length = 0;
  for (const c of clips) {
    const start = Math.max(0, length - (c.transition?.duration ?? 0));
    out.push(start);
    length = start + lengthOf(c);
  }
  return out;
}

/** Each clip's start in the finished video, by id, and the video's length. */
export function starts(p: Project): { at: Map<string, number>; length: number } {
  const from = clipStarts(p.clips);
  const last = p.clips.at(-1);
  return {
    at: new Map(p.clips.map((c, i) => [c.id, from[i] as number])),
    length: last ? (from.at(-1) as number) + lengthOf(last) : 0,
  };
}

/** `m:ss.cc`, to the hundredth of a second. */
export const stamp = (seconds: number) => {
  const cs = Math.round(seconds * 100);
  const m = Math.floor(cs / 6000);
  const s = String(Math.floor(cs / 100) % 60).padStart(2, "0");
  return `${m}:${s}.${String(cs % 100).padStart(2, "0")}`;
};

/** `n` without trailing zeros, for the outline. */
const short = (n: number) => String(Number(n.toFixed(2)));

/**
 * The project as a few lines for the agent: each clip at its place in the
 * finished video with its source stretch, what's on it under it, then what's
 * timed from the start of the video.
 */
export function outline(p: Project, file: string): string {
  const { at, length } = starts(p);
  const head = [
    p.size ?? "size of the first clip's source",
    p.fps ? `${p.fps} fps` : undefined,
    p.split ? "split" : undefined,
    stamp(length),
    p.captions
      ? `captions on${p.captions.perCue ? ` (${p.captions.perCue} a cue)` : ""}`
      : undefined,
    p.level ? `sources levelled to ${p.level.target} LUFS` : undefined,
    p.words && `word fixes saved: ${p.words.length}`,
    p.look
      ? p.look.skipped
        ? `look skipped ${lookBy(p.look)}`
        : `look ${basename(p.look.file ?? "")}${p.look.mood ? ` (${p.look.mood})` : ""}, ${p.look.approved ? `approved ${lookBy(p.look)}` : "not approved yet"}`
      : undefined,
  ].filter(Boolean);
  const line = (t: Text | Insert | Sound | Adjust, base: number) => {
    if ("at" in t) {
      const how = [
        t.volume === undefined ? "" : ` volume ${short(t.volume)}`,
        t.loop ? " loop" : "",
        t.duck ? " duck" : "",
      ].join("");
      const what = t.generator
        ? `music ${basename(t.generator.generator)}`
        : `audio ${basename(t.path ?? "")}`;
      return `${t.id}  ${stamp(base + t.at)}  ${what}${how}`;
    }
    const when = `${stamp(base + t.from)}-${stamp(base + t.to)}`;
    if ("text" in t) return `${t.id}  ${when}  text ${JSON.stringify(t.text)}${placeOf(t)}`;
    const fx = t.effects?.length ? ` effects ${t.effects.map((e) => e.name).join(", ")}` : "";
    if (!("path" in t)) return `${t.id}  ${when}  adjust${fx}`;
    const look = [
      t.box ? ` box ${short(t.box.x)},${short(t.box.y)} ${short(t.box.w)}x${short(t.box.h)}` : "",
      t.blend ? ` blend ${t.blend}` : "",
      t.moves?.length ? ` moves ${t.moves.length}` : "",
    ].join("");
    return `${t.id}  ${when}  ${/\.html?$/i.test(t.path) ? "overlay" : "insert"} ${basename(t.path)}${look}${fx}`;
  };
  const lines = [`${file}: ${head.join(", ")}`];
  for (const c of p.clips) {
    const start = at.get(c.id) ?? 0;
    const look = [
      c.transition ? `  ${c.transition.type} in ${short(c.transition.duration)} s` : "",
      c.lead ? `  ${c.lead > 0 ? "J" : "L"} cut ${short(Math.abs(c.lead))} s` : "",
      c.speed && c.speed !== 1 ? `  speed ${short(c.speed)}x` : "",
      c.focus ? `  focus ${short(c.focus.x)},${short(c.focus.y)}` : "",
      c.zoom && c.zoom !== 1 ? `  zoom ${short(c.zoom)}` : "",
      c.moves?.length
        ? `  moves ${c.moves.map((m) => `${short(m.at)}s${m.zoom === undefined ? "" : ` zoom ${short(m.zoom)}`}${m.focus ? ` focus ${short(m.focus.x)},${short(m.focus.y)}` : ""}`).join("; ")}`
        : "",
    ].join("");
    lines.push(
      `${c.id}  ${stamp(start)}-${stamp(start + lengthOf(c))}  ${basename(c.path)} ${short(c.from)}-${short(c.to)}${look}`,
    );
    for (const t of attached(p)) if (t.clip === c.id) lines.push(`    ${line(t, start)}`);
  }
  for (const t of attached(p)) if (t.clip === undefined) lines.push(line(t, 0));
  if (!p.clips.length)
    lines.push('No clips yet: add one with { op: "add", type: "clip", path, from, to }.');
  return lines.join("\n");
}

/** What render takes: everything timed in the finished video, every path absolute. */
export type Compiled = {
  clips: {
    path: string;
    from: number;
    to: number;
    focus?: Point;
    zoom?: number;
    speed?: number;
    moves?: Move[];
    transition?: Transition;
    /** The stretch of the source its sound comes from, where a J or L cut moves it off the picture's. */
    sound?: { from: number; to: number };
    effects?: Clip["effects"];
  }[];
  texts: Omit<Text, "id" | "clip">[];
  inserts: ({ path: string; from: number; to: number } & Omit<
    Insert,
    "id" | "path" | "clip" | "from" | "to"
  >)[];
  /** Adjustment layers, timed in the finished video. */
  adjust: { from: number; to: number; effects: Effects }[];
  /** A generated sound has `generator` (its module's path resolved) instead of `path`. */
  sounds: {
    path?: string;
    generator?: Generated;
    at: number;
    skip?: number;
    volume: number;
    loop: boolean;
    duck: boolean;
  }[];
  /** The finished video's length, in seconds. */
  length: number;
  size?: string;
  fps?: number;
  split?: { top: Area; bottom: Area };
  captions?: Captions;
  /** The project's fixed words, by absolute path. */
  words?: Fix[];
};

/** `p` as render's inputs, its relative paths taken from `dir`, the project file's folder. */
export function compile(p: Project, dir: string): Compiled {
  const { at, length } = starts(p);
  const base = (clip?: string) => (clip === undefined ? 0 : (at.get(clip) ?? 0));
  const path = (f: string) => resolve(dir, f);
  // An effect's file (a LUT) is relative to the project like everything else.
  const files = (effects?: Effects) =>
    effects?.map((e) => (typeof e.file === "string" ? { ...e, file: path(e.file) } : e));
  return clean({
    clips: p.clips.map(({ id, path: f, lead, ...rest }, i) => {
      // A lead in finished seconds is that much source at the clip's speed.
      const speed = rest.speed ?? 1;
      const next = p.clips[i + 1]?.lead ?? 0;
      const sound =
        lead || next
          ? { from: ms(rest.from - (lead ?? 0) * speed), to: ms(rest.to - next * speed) }
          : undefined;
      return clean({ path: path(f), ...rest, effects: files(rest.effects), sound });
    }),
    texts: p.texts.map(({ id: _, text, clip, from, to, ...rest }) =>
      clean({ text, from: base(clip) + from, to: base(clip) + to, ...rest }),
    ),
    inserts: p.inserts.map(({ id: _, path: f, clip, from, to, effects, ...look }) =>
      clean({
        path: path(f),
        from: base(clip) + from,
        to: base(clip) + to,
        ...look,
        effects: files(effects),
      }),
    ),
    adjust: (p.adjust ?? []).map(({ clip, from, to, effects }) => ({
      from: base(clip) + from,
      to: base(clip) + to,
      effects: files(effects) as Effects,
    })),
    sounds: p.audio.map(
      ({ path: f, generator: g, clip, at: when, skip, volume = 1, loop = false, duck = false }) =>
        clean({
          path: f === undefined ? undefined : path(f),
          generator: g && { ...g, generator: path(g.generator) },
          at: base(clip) + when,
          skip,
          volume,
          loop,
          duck,
        }),
    ),
    length,
    size: p.size,
    fps: p.fps,
    split: p.split,
    captions: p.captions ?? undefined,
    words: p.words?.map((f) => ({ ...f, path: path(f.path) })),
  });
}

/**
 * The cut as text, for reading the edit and choosing what to cut: each clip
 * at its place in the finished video, then its words, a line a sentence,
 * each line at the time it starts in the finished video.
 */
export function transcript(p: Project, file: string, words: Words): string {
  const { at, length } = starts(p);
  const lines = [`${file}: the words in the cut (${stamp(length)})`];
  for (const c of p.clips) {
    const start = at.get(c.id) ?? 0;
    lines.push(`${c.id}  ${stamp(start)}  ${basename(c.path)} ${short(c.from)}-${short(c.to)}`);
    const said = wordsIn(c, heard(p, words)(c.path));
    if (!said.length) lines.push("    (no speech)");
    let line: string[] = [];
    let when = 0;
    for (const w of said) {
      if (!line.length) when = start + (Math.max(w.start, c.from) - c.from) / (c.speed ?? 1);
      line.push(w.word.trim());
      if (/[.?!]["')\]]?$/.test(w.word) || line.length >= 25) {
        lines.push(`    [${stamp(when)}] ${line.join(" ")}`);
        line = [];
      }
    }
    if (line.length) lines.push(`    [${stamp(when)}] ${line.join(" ")}`);
  }
  return lines.join("\n");
}

/**
 * The sources a project and its ops ask for, and the stretches of each: what
 * cut_words needs heard. Each clip there is after each op, so an add, trim or
 * set earlier in the batch counts (#235). Given the words heard so far, the
 * cut_words ops are replayed too, so a trim of a clip one of them splits off
 * asks for its stretch; hear that, and ask again until nothing new comes.
 */
export function wanted(
  p: Project,
  ops: unknown[],
  words?: Words,
  gaps?: Gaps,
): Map<string, { from: number; to: number }[]> {
  const out = new Map<string, { from: number; to: number }[]>();
  const seen = new Set<string>();
  const take = (q: Project) => {
    for (const c of q.clips) {
      const key = JSON.stringify([c.path, c.from, c.to]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.set(c.path, [...(out.get(c.path) ?? []), { from: c.from, to: c.to }]);
    }
  };
  const q = structuredClone(p);
  take(q);
  for (const op of ops) {
    // A cut_words is replayed once there are words for it, so the clips it
    // splits off are there for the ops after it (the engine hears again).
    if ((op as Obj)?.op === "cut_words" && !words) continue;
    try {
      step(q, op, "op", [], words, gaps);
    } catch {
      // A clip a cut_words made before its words were heard, or a batch that fails anyway.
      continue;
    }
    take(q);
  }
  return out;
}

export { edit, load, save } from "./file.ts";
export { type Fix, fixed, wordList } from "./fixes.ts";
