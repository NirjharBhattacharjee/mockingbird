import { basename, resolve } from "node:path";
import { adjust, check, clip, insert, KINDS, sound, text } from "./check.ts";
import { cutWords, type Gaps, type Words, wordsIn } from "./cut-words.ts";
import { type Fix, fixWord, heard, relink } from "./fixes.ts";
import { lookBy } from "./look.ts";
import { clean, fail, num, type Obj, obj, str } from "./read.ts";
import { placeOf, type Text } from "./text.ts";
import { carry, cutMasks, dropPast, kept, shift } from "./tied.ts";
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
import { attached, framing, lengthOf } from "./types.ts";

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

/** `p` without the items in `ids`, from whichever list each is in. */
export function drop(p: Project, ids: Set<string>) {
  p.texts = p.texts.filter((t) => !ids.has(t.id));
  p.inserts = p.inserts.filter((t) => !ids.has(t.id));
  p.audio = p.audio.filter((t) => !ids.has(t.id));
  if (p.adjust) p.adjust = p.adjust.filter((t) => !ids.has(t.id));
}

const PREFIX = { clips: "c", texts: "t", inserts: "b", audio: "a", adjust: "j" } as const;

/** The first `<prefix>N` no item has. */
function freeId(p: Project, prefix: string): string {
  const ids = new Set(KINDS.flatMap(([key]) => (p[key] ?? []).map((i) => i.id)));
  for (let n = 1; ; n++) if (!ids.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

/** The list `id` is in, and where. */
function find(p: Project, id: unknown) {
  for (const [key] of KINDS) {
    const index = ((p[key] ?? []) as { id: string }[]).findIndex((i) => i.id === id);
    if (index >= 0) return { key, index };
  }
  return fail(`No item has the id ${JSON.stringify(id)}`);
}

export function findClip(p: Project, id: unknown): Clip {
  const { key, index } = find(p, id);
  if (key !== "clips") fail(`${id} isn't a clip`);
  return p.clips[index] as Clip;
}

/** To the millisecond, so a file the agent reads says 2.7 and not 2.6999999999999997. */
export const ms = (t: number) => Math.round(t * 1000) / 1000;

const OPS = ["add", "remove", "split", "trim", "move", "set", "cut_words", "fix_word", "relink"];
const READ = { clip, text, insert, audio: sound, adjust } as const;
const LIST = {
  clip: "clips",
  text: "texts",
  insert: "inserts",
  audio: "audio",
  adjust: "adjust",
} as const;

/** One op applied to `p` in place. */
function step(p: Project, raw: unknown, what: string, notes: string[], words?: Words, gaps?: Gaps) {
  if (typeof raw !== "object" || raw === null) fail(`${what} must be an object`);
  const { op, ...a } = raw as Obj;
  switch (op) {
    case "add": {
      const { type: asked, index, ...given } = a;
      kept(given, what, "given");
      // An overlay (#163) is an insert whose picture is an HTML page, rendered
      // with its transparency at render time; it's kept as one, so it stays on
      // its clip through split, trim and remove like any insert.
      const overlay = asked === "overlay";
      if (overlay && !(typeof given.page === "string" && /\.html?$/i.test(given.page))) {
        fail(`${what}: an overlay needs page, the path of an .html page`);
      }
      const { page, ...rest } = given;
      const fields = overlay ? { ...rest, path: page } : given;
      const type = overlay ? "insert" : asked;
      if (!(typeof type === "string" && type in READ)) {
        fail(`${what}: add needs type: clip, text, insert, overlay, audio or adjust`);
      }
      const kind = type as keyof typeof READ;
      const key = LIST[kind];
      const item = READ[kind]({ id: freeId(p, PREFIX[key]), ...fields }, what);
      p[key] ??= [];
      const list = p[key] as unknown[];
      const at = index === undefined ? list.length : num(index, `${what}.index`, 0, list.length);
      list.splice(Math.round(at), 0, item);
      return;
    }
    case "remove": {
      const { key, index } = find(p, a.id);
      (p[key] as unknown[]).splice(index, 1);
      if (key !== "clips") return;
      // What was on the clip goes with it; the cut closes up behind it.
      const on = attached(p).filter((t) => t.clip === a.id);
      if (!on.length) return;
      const ids = new Set(on.map((t) => t.id));
      drop(p, ids);
      notes.push(`removed ${[...ids].join(", ")} with ${a.id}`);
      return;
    }
    case "split": {
      obj(a, what, ["id", "at", "newId"]);
      const c = findClip(p, a.id);
      const at = num(a.at, `${what}.at`, 0, Number.MAX_VALUE);
      if (!(c.from < at && at < c.to)) {
        fail(`${what}: split ${c.id} at a source time inside it, from ${c.from} to ${c.to}`);
      }
      const id = a.newId === undefined ? freeId(p, "c") : str(a.newId, `${what}.newId`);
      // Where the split falls in the finished video, which a speed changes.
      const offset = (at - c.from) / (c.speed ?? 1);
      // What's on the clip is timed to the millisecond, so it moves by a whole
      // number of them: an unrounded offset could round a 1 ms text's two ends
      // to one time and fail the batch (#235). Moves keep the exact one.
      const shift = ms(offset);
      const second: Clip = { ...c, id, from: at };
      const f = offset / lengthOf(c);
      cutMasks(second, f, 1, at - c.from);
      cutMasks(c, 0, f, 0);
      delete second.transition;
      delete second.lead;
      if (c.moves?.length) {
        // The second half starts framed as the first half was there, and keeps the moves after.
        Object.assign(second, framing(c, offset));
        second.moves = c.moves
          .filter((m) => m.at > offset)
          .map((m) => ({ ...m, at: ms(m.at - offset) }));
        c.moves = c.moves.filter((m) => m.at <= offset);
        if (!second.moves.length) delete second.moves;
        if (!c.moves.length) delete c.moves;
      }
      p.clips.splice(p.clips.indexOf(c) + 1, 0, second);
      c.to = at;
      carry(p, c.id, id, shift);
      return;
    }
    case "trim": {
      obj(a, what, ["id", "from", "to"]);
      const c = findClip(p, a.id);
      const from = a.from === undefined ? c.from : num(a.from, `${what}.from`, 0, Number.MAX_VALUE);
      const to = a.to === undefined ? c.to : num(a.to, `${what}.to`, 0, Number.MAX_VALUE);
      if (!(from < to)) fail(`${what}: ${c.id} needs from < to; got ${from} and ${to}`);
      // How far the clip's picture moves in the finished video: a speed changes it.
      const by = (c.from - from) / (c.speed ?? 1);
      const old = lengthOf(c);
      cutMasks(c, -by / old, (to - c.from) / (c.speed ?? 1) / old, from - c.from);
      if (c.moves?.length && by < 0) {
        // Trimmed off the start: frame the new start as it was there, and keep the moves after.
        Object.assign(c, framing(c, -by));
        c.moves = c.moves.filter((m) => m.at > -by).map((m) => ({ ...m, at: ms(m.at + by) }));
      } else if (c.moves?.length) c.moves = c.moves.map((m) => ({ ...m, at: ms(m.at + by) }));
      Object.assign(c, { from, to });
      if (c.moves) c.moves = c.moves.filter((m) => m.at <= lengthOf(c));
      if (c.moves && !c.moves.length) delete c.moves;
      if (by) shift(p, c.id, by, notes);
      dropPast(p, c.id, lengthOf(c), notes);
      return;
    }
    case "move": {
      obj(a, what, ["id", "index"]);
      const c = findClip(p, a.id);
      const index = Math.round(num(a.index, `${what}.index`, 0, p.clips.length - 1));
      p.clips.splice(p.clips.indexOf(c), 1);
      p.clips.splice(index, 0, c);
      return;
    }
    case "set": {
      const { id, ...fields } = a;
      // null clears a field: focus, a text's clip, the captions.
      const merge = (target: Obj) => {
        for (const [k, v] of Object.entries(fields)) {
          if (v === null && k !== "captions") delete target[k];
          else target[k] = v;
        }
      };
      if (id === undefined) {
        obj(fields, what, ["size", "fps", "split", "captions", "level", "look", "transcription"]);
        merge(p as unknown as Obj);
        return;
      }
      if ("id" in fields) fail(`${what}: an id can't be changed`);
      const { key, index } = find(p, id);
      const item = (p[key] as unknown as Obj[])[index] as Obj;
      kept(fields, what, "set", item);
      merge(item);
      return;
    }
    case "cut_words":
      cutWords(p, a, what, notes, { step, freeId }, words && heard(p, words), gaps);
      return;
    case "fix_word":
      return fixWord(p, a, what, words);
    case "relink":
      return relink(p, a, what);
    default:
      fail(`${what}: op must be one of ${OPS.join(", ")}; got ${JSON.stringify(op)}`);
  }
}

/**
 * `ops` applied to a copy of `p`, all of them or none: the first that fails
 * throws, naming it, and `p` is left as it was. `notes` says what an op did
 * besides what was asked, like removing a text whose words were cut.
 * `words` gives a source's words, for cut_words, and `gaps` its silences.
 */
export function apply(
  p: Project,
  ops: unknown[],
  words?: Words,
  gaps?: Gaps,
): { project: Project; notes: string[] } {
  const next = structuredClone(p);
  const notes: string[] = [];
  ops.forEach((op, i) => {
    const what = `ops[${i}]${typeof (op as Obj)?.op === "string" ? ` (${(op as Obj).op})` : ""}`;
    step(next, op, what, notes, words, gaps);
  });
  return { project: check(next), notes };
}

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
