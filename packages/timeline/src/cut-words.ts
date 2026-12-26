import { findClip, freeId, ms, step } from "./ops.ts";
import { bool, fail, maybe, num, type Obj, obj, str } from "./read.ts";
import type { Clip, Project } from "./types.ts";

/**
 * A word heard in a source: its start and end, in seconds in that source. A
 * phrase the dictionary made one word has the words it was as `parts` (#885).
 */
export type Word = { word: string; start: number; end: number; parts?: Word[] };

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

/**
 * The words said in clip `c`: those whose middle is inside it, as captions
 * count them. Of a phrase the dictionary made one word, with an edge of the
 * clip inside it, only the words that are heard, as they were (#885).
 */
export const wordsIn = (c: { from: number; to: number }, words: Word[]): Word[] => {
  const inside = (w: Word) => {
    const middle = (w.start + w.end) / 2;
    return middle >= c.from && middle < c.to;
  };
  return words.flatMap((w) => {
    if (!w.parts) return inside(w) ? [w] : [];
    const said = w.parts.filter(inside);
    return said.length === w.parts.length ? [w] : said;
  });
};

/**
 * How far past the last word kept a cut lands, and how far before the next:
 * auto-editor's margin. Less where the words are closer than that.
 */
const MARGIN = 0.2;

/** A cut_words op's `margin` and `snap`, in seconds; SNAP and MARGIN unless it gives them. */
type Reach = { margin: number; snap: number };

/**
 * A word for matching: no case, no punctuation, and ’ the same as ' ("I’m" is
 * "i'm"). A script's own marks stay, since they tell words apart (Thai มา and
 * ม้า, Hindi का and की). Marks any script can take, such as Arabic's optional
 * vowels, go.
 */
const plain = (w: string) =>
  w
    .normalize("NFC")
    .toLocaleLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}\p{M}']|\p{sc=Inherited}/gu, "");

/** Scripts written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Burmese) and Chinese and Japanese punctuation. */
export const SPACELESS =
  /[\u3000-\u30ff\uff00-\uffef\p{sc=Han}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
/** A word that ends a sentence: its mark, Hindi, Bangla, Arabic, Urdu, Chinese and Japanese ones too, and a closing quote or bracket. */
export const SENTENCE_END = /[.?!।॥؟۔。！？]["'”’»)\]」』]?$/;
const EACH_SPACELESS = new RegExp(SPACELESS, "gu");

/**
 * `text` as words to match. A script without spaces is matched a character at
 * a time, so a quote finds its words however the transcript split them.
 */
export const plainWords = (text: string) =>
  text
    .split(/\s+/)
    .flatMap((w) => plain(w).replace(EACH_SPACELESS, " $& ").split(" "))
    .filter(Boolean);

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
 * That `query` is said only with a part of one word, such as a name the
 * dictionary fixed: inside it, over an edge of it, or as the words it was. How
 * a refusal ends, or undefined.
 */
export function partOf(said: Spoken, query: string[], scope?: Set<string>): string | undefined {
  // As the cut reads, then with each name as the words it was (#1161).
  for (const was of [false, true]) {
    const tokens = said.flatMap((s) => {
      const name = was && s.word.parts;
      const all = plainWords(name ? name.map((w) => w.word).join(" ") : s.word.word);
      return all.map((t, k) => ({ t, s, inside: !!name, first: !k, last: k === all.length - 1 }));
    });
    for (let at = 0; at + query.length <= tokens.length; at++) {
      const run = tokens.slice(at, at + query.length);
      if (!run.every((r, k) => r.t === query[k] && (!scope || scope.has(r.s.clip.id)))) continue;
      const cut =
        run.find((r) => r.inside) ??
        (run[0]?.first ? undefined : run[0]) ??
        (run.at(-1)?.last ? undefined : run.at(-1));
      if (cut) {
        const how = run.every((r) => r.s === cut.s) ? "is part of" : "runs into";
        return `${how} "${cut.s.word.word.trim()}" in ${cut.s.clip.id}, which is cut or fixed whole: give all of it`;
      }
    }
  }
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
  gaps: Gaps | undefined,
  /** Gets the id of each clip a split makes. */
  made: Set<string> | undefined,
  { margin, snap }: Reach,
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
export function cutWords(
  p: Project,
  a: Obj,
  what: string,
  notes: string[],
  words?: Words,
  gaps?: Gaps,
) {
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
  const missing = (said: Spoken, text: unknown, q: string[]) =>
    `${what}: "${text}" ${partOf(said, q, scope) ?? `isn't said in ${where}. Words match without case or punctuation; \`transcribe\` with the project shows the cut's words.`}`;
  if (a.text !== undefined) {
    if (a.from !== undefined || a.to !== undefined)
      fail(`${what}: give text, or from and to, not both`);
    const q = query(a.text, "text");
    const said = spoken(p, words);
    const found = places(said, q, scope);
    if (!found.length) fail(missing(said, a.text, q));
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
  if (a.from === undefined || a.to === undefined)
    fail(
      `${what}: give text, the words to cut as \`transcribe\` with the project shows them, or from and to, the first words and the last of a longer stretch, across clips if it runs that far. margin is the seconds kept beside the words left (${MARGIN}), and snap how far a cut may move to land in a pause (${SNAP}; 0 is off)`,
    );
  if (all) fail(`${what}: all works with text, not from and to`);
  const [start, end] = [query(a.from, "from"), query(a.to, "to")];
  const said = spoken(p, words);
  const begins = places(said, start, scope);
  if (!begins.length) fail(missing(said, a.from, start));
  if (begins.length > 1) {
    fail(
      `${what}: "${a.from}" is said ${begins.length} times (in ${listed(said, begins)}); add words to it or give its clip`,
    );
  }
  const first = (begins[0] as { first: number }).first;
  // The first place `to` is said from there on, so a range can run across clips.
  const stop = places(said, end).find((at) => at.first >= first);
  if (stop === undefined)
    fail(`${what}: "${a.to}" ${partOf(said.slice(first), end) ?? `isn't said after "${a.from}"`}`);
  cutSaid(p, said, first, (stop as { last: number }).last, notes, gaps, undefined, reach);
}
