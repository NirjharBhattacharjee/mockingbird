import { basename, resolve } from "node:path";
import { adjust, check, clip, insert, KINDS, sound, text } from "./check.ts";
import { type Fix, fixWord, heard, relink } from "./fixes.ts";
import { lookBy } from "./look.ts";
import { bool, clean, fail, maybe, num, type Obj, obj, str } from "./read.ts";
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

/** A word heard in a source: its start and end, in seconds in that source. */
export type Word = { word: string; start: number; end: number };

/** A source's words, in order, by the path the project gives it. */
export type Words = (path: string) => Word[];

/** A source's silences, in seconds, by the path the project gives it: where a cut can land unheard. */
export type Gaps = (path: string) => { from: number; to: number }[];

/**
 * How far from Whisper's guess a cut looks for a silence. Whisper's word
 * times run up to about half a second off (0.45 s late on a recorded talk),
 * so a cut placed by them alone can clip a word kept or leave half of one cut.
 */
const SNAP = 0.6;

/** The silence in clip `c` nearest `at`, within `snap` of it. */
function silenceNear(gaps: { from: number; to: number }[], at: number, c: Clip, snap: number) {
  const off = (g: { from: number; to: number }) => Math.abs((g.from + g.to) / 2 - at);
  return gaps
    .filter((g) => g.from >= c.from && g.to <= c.to && off(g) <= snap)
    .sort((a, b) => off(a) - off(b))[0];
}

/** The words said in clip `c`: those whose middle is inside it, as captions count them. */
export const wordsIn = (c: { from: number; to: number }, words: Word[]) =>
  words.filter((w) => {
    const middle = (w.start + w.end) / 2;
    return middle >= c.from && middle < c.to;
  });

/**
 * How far past the last word kept a cut lands, and how far before the next:
 * auto-editor's margin. Less where the words are closer than that.
 */
const MARGIN = 0.2;

/** A cut_words op's `margin` and `snap`, in seconds; SNAP and MARGIN unless it gives them. */
type Reach = { margin: number; snap: number };

/** A word for matching: no case, no punctuation, and ’ the same as ' ("I’m" is "i'm"). */
const plain = (w: string) =>
  w
    .toLocaleLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}']/gu, "");
export const plainWords = (text: string) => text.split(/\s+/).map(plain).filter(Boolean);

/** Every word said in the cut, in order, with its clip. */
export function spoken(p: Project, words: Words) {
  return p.clips.flatMap((clip) =>
    wordsIn(clip, words(clip.path)).map((word, i, all) => ({ clip, word, i, all })),
  );
}

type Spoken = ReturnType<typeof spoken>;

/**
 * Where `query` is said in `said`, as the first and last word's positions,
 * in the clips `scope` names if given. A word can hold more than one: a
 * dictionary correction makes "geminipro" "Gemini Pro" (#235).
 */
export function places(said: Spoken, query: string[], scope?: Set<string>) {
  const tokens = said.flatMap((s, i) => plainWords(s.word.word).map((t, k) => ({ t, i, k })));
  const found: { first: number; last: number }[] = [];
  for (let at = 0; at + query.length <= tokens.length; at++) {
    const run = tokens.slice(at, at + query.length);
    const first = run[0] as (typeof run)[number];
    const last = run.at(-1) as (typeof run)[number];
    // Whole words only: a quote starts on a word's first part and ends on its last.
    const ends = plainWords((said[last.i] as Spoken[number]).word.word).length - 1;
    if (first.k !== 0 || last.k !== ends) continue;
    if (scope && run.some((r) => !scope.has((said[r.i] as Spoken[number]).clip.id))) continue;
    if (run.every((r, k) => r.t === query[k])) found.push({ first: first.i, last: last.i });
  }
  return found;
}

/**
 * Cuts the words `said[first..last]` out of their clips, a clip at a time:
 * from just after the word before them to just before the word after,
 * `margin` either side where the pause allows. Each edge moves into the
 * silence nearest it (within `snap`) if `gaps` has one, since silence is
 * measured to the millisecond and Whisper's word times aren't. An edge that
 * can't says so in `notes`. A clip left with nothing goes.
 */
function cutSaid(
  p: Project,
  said: Spoken,
  first: number,
  last: number,
  notes: string[],
  gaps?: Gaps,
  /** Gets the id of each clip a split makes. */
  made?: Set<string>,
  { margin, snap }: Reach = { margin: MARGIN, snap: SNAP },
) {
  const cuts: { id: string; from: number; to: number }[] = [];
  const unsnapped = new Set<string>();
  for (let k = first; k <= last; k++) {
    const s = said[k] as Spoken[number];
    const cut = cuts.at(-1);
    if (cut && cut.id === s.clip.id) continue;
    // The last of this clip's words in the run.
    let end = k;
    while (end < last && (said[end + 1] as Spoken[number]).clip.id === s.clip.id) end++;
    const { clip, all } = s;
    const before = all[s.i - 1];
    const after = all[(said[end] as Spoken[number]).i + 1];
    const lastWord = (said[end] as Spoken[number]).word;
    let from = before
      ? Math.max(before.end, Math.min(before.end + margin, s.word.start))
      : clip.from;
    let to = after ? Math.min(after.start, Math.max(after.start - margin, lastWord.end)) : clip.to;
    const silences = snap > 0 ? (gaps?.(clip.path) ?? []) : [];
    const a = before && silenceNear(silences, (before.end + s.word.start) / 2, clip, snap);
    const b = after && silenceNear(silences, (lastWord.end + after.start) / 2, clip, snap);
    const snapped = [
      a ? Math.min(a.from + margin, (a.from + a.to) / 2) : from,
      b ? Math.max(b.to - margin, (b.from + b.to) / 2) : to,
    ] as const;
    // Both edges in one silence would cut nothing, or a stretch of that
    // silence and not the words: keep Whisper's then.
    const ok = !(a && a === b) && snapped[1] - snapped[0] >= 0.05;
    if (ok) [from, to] = snapped;
    if (gaps && snap > 0) {
      if (before && (!a || !ok)) unsnapped.add("start");
      if (after && (!b || !ok)) unsnapped.add("end");
    }
    const span = {
      id: clip.id,
      from: ms(Math.max(clip.from, from)),
      to: ms(Math.min(clip.to, to)),
    };
    // Overlapping word times can leave nothing to remove: say so rather than keep it.
    if (!(span.to > span.from)) {
      throw new Error(`cut_words: couldn't place a cut around "${s.word.word}" in ${clip.id}`);
    }
    cuts.push(span);
  }
  for (const { id, from, to } of cuts) {
    const c = findClip(p, id);
    const whole = from <= c.from + 1e-6;
    const end = to >= c.to - 1e-6;
    if (whole && end) step(p, { op: "remove", id }, `cut_words`, notes);
    else if (whole) step(p, { op: "trim", id, from: to }, `cut_words`, notes);
    else if (end) step(p, { op: "trim", id, to: from }, `cut_words`, notes);
    else {
      const second = freeId(p, "c");
      step(p, { op: "split", id, at: from, newId: second }, `cut_words`, notes);
      step(p, { op: "trim", id: second, from: to }, `cut_words`, notes);
      made?.add(second);
    }
  }
  const length = cuts.reduce((sum, c) => sum + c.to - c.from, 0);
  const words = said.slice(first, last + 1).map((s) => s.word.word.trim());
  const shown =
    words.length > 8
      ? `${words.slice(0, 4).join(" ")} … ${words.slice(-3).join(" ")}`
      : words.join(" ");
  notes.push(
    `cut "${shown}" (${words.length} word${words.length === 1 ? "" : "s"}, ${length.toFixed(2)} s)`,
  );
  if (unsnapped.size) {
    notes.push(
      `cut "${shown}": no usable silence within ${snap} s of its ${[...unsnapped].join(" and ")}, so ${unsnapped.size > 1 ? "they land" : "it lands"} on Whisper's word times, which can be 0.5 s off; \`snap\` looks further`,
    );
  }
}

/** cut_words: the words given as `text`, or from `from` to `to`, cut out of the cut. */
function cutWords(p: Project, a: Obj, what: string, notes: string[], words?: Words, gaps?: Gaps) {
  obj(a, what, ["text", "from", "to", "clip", "all", "margin", "snap"]);
  if (!words) return fail(`${what}: cut_words needs the transcript, which only the engine has`);
  const clipId = maybe(a.clip, (c) => findClip(p, c).id);
  // The clip asked for, and what splitting it makes: its later words are there (#235).
  const scope = clipId === undefined ? undefined : new Set([clipId]);
  const all = maybe(a.all, (b) => bool(b, `${what}.all`)) ?? false;
  const reach: Reach = {
    margin: maybe(a.margin, (n) => num(n, `${what}.margin`, 0, 1)) ?? MARGIN,
    snap: maybe(a.snap, (n) => num(n, `${what}.snap`, 0, 2)) ?? SNAP,
  };
  const where = clipId ?? "the cut";
  const query = (v: unknown, key: string) => {
    const q = plainWords(str(v, `${what}.${key}`));
    if (!q.length) fail(`${what}.${key} has no words`);
    return q;
  };
  const listed = (said: Spoken, found: { first: number }[]) =>
    found
      .slice(0, 5)
      .map(({ first }) => (said[first] as Spoken[number]).clip.id)
      .join(", ");
  const missing = (text: unknown) =>
    `${what}: "${text}" isn't said in ${where}. Words match without case or punctuation; \`transcribe\` with the project shows the cut's words.`;
  if (a.text !== undefined) {
    if (a.from !== undefined || a.to !== undefined)
      fail(`${what}: give text, or from and to, not both`);
    const q = query(a.text, "text");
    const said = spoken(p, words);
    const found = places(said, q, scope);
    if (!found.length) fail(missing(a.text));
    if (found.length > 1 && !all) {
      fail(
        `${what}: "${a.text}" is said ${found.length} times (in ${listed(said, found)}); add words around it, give its clip, or all: true`,
      );
    }
    // One at a time, since each cut changes the clips the next is found in.
    for (let n = 0; n < found.length; n++) {
      const now = spoken(p, words);
      const at = places(now, q, scope)[0];
      if (at === undefined) break;
      cutSaid(p, now, at.first, at.last, notes, gaps, scope, reach);
    }
    return;
  }
  if (all) fail(`${what}: all works with text, not from and to`);
  const [start, end] = [query(a.from, "from"), query(a.to, "to")];
  const said = spoken(p, words);
  const begins = places(said, start, scope);
  if (!begins.length) fail(missing(a.from));
  if (begins.length > 1) {
    fail(
      `${what}: "${a.from}" is said ${begins.length} times (in ${listed(said, begins)}); add words to it or give its clip`,
    );
  }
  const first = (begins[0] as { first: number }).first;
  // The first place `to` is said from there on, so a range can run across clips.
  const stop = places(said, end).find((at) => at.first >= first);
  if (stop === undefined) fail(`${what}: "${a.to}" isn't said after "${a.from}"`);
  cutSaid(p, said, first, (stop as { last: number }).last, notes, gaps, undefined, reach);
}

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
      cutWords(p, a, what, notes, words && heard(p, words), gaps);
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
