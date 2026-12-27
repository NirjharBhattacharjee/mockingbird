import { adjust, check, clip, insert, KINDS, sound, text } from "./check.ts";
import { cutWords, type Gaps, type Words } from "./cut-words.ts";
import { fixWord, heard, relink } from "./fixes.ts";
import { fail, num, type Obj, obj, str } from "./read.ts";
import { carry, cutMasks, dropPast, kept, shift } from "./tied.ts";
import type { Clip, Project } from "./types.ts";
import { attached, framing, lengthOf } from "./types.ts";

/** `p` without the items in `ids`, from whichever list each is in. */
export function drop(p: Project, ids: Set<string>) {
  p.texts = p.texts.filter((t) => !ids.has(t.id));
  p.inserts = p.inserts.filter((t) => !ids.has(t.id));
  p.audio = p.audio.filter((t) => !ids.has(t.id));
  if (p.adjust) p.adjust = p.adjust.filter((t) => !ids.has(t.id));
}

const PREFIX = { clips: "c", texts: "t", inserts: "b", audio: "a", adjust: "j" } as const;

/** The first `<prefix>N` no item has. */
export function freeId(p: Project, prefix: string): string {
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
export function step(
  p: Project,
  raw: unknown,
  what: string,
  notes: string[],
  words?: Words,
  gaps?: Gaps,
) {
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
        obj(fields, what, [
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
        ]);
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
