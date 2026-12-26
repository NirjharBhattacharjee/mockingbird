import { partOf, places, plainWords, spoken, type Word, type Words, wordsIn } from "./cut-words.ts";
import { fail, findClip, maybe, num, obj, type Project, stamp, starts, str } from "./index.ts";

/**
 * Words corrected by hand (#408). A transcription can mishear a word, and
 * the words come from the engine's cache, not the project. A fix in the
 * project says what the word said `at` seconds into the source `path` (its
 * start as heard) really is; captions, render, `transcribe` and cut_words
 * then read it so. One on a phrase the dictionary made one word says where the
 * phrase ends too, as `to`; without it, a fix is on one word as heard (#885).
 */
export type Fix = { path: string; at: number; to?: number; word: string };

/**
 * How far a fix's `at` may be from its word's start. A word is fixed at its
 * start exactly, but heard again with another model it can start a little
 * off; the nearest word within this is the one.
 */
const NEAR = 0.25;

/** Opening brackets and quotes; an apostrophe only when one closes it, so 'cause keeps its own. */
const OPENING = /^(?:[\p{Ps}\p{Pi}"¿¡]|'(?=.*'\p{P}*$))*/u;

/** `word` with the heard one's leading space and punctuation around it, unless it brings its own. */
const dress = (heard: string, word: string) => {
  const lead = /^\s*/.exec(heard)?.[0] ?? "";
  const open = OPENING.exec(heard.trim())?.[0] ?? "";
  const end = /\p{P}*$/u.exec(heard.trim())?.[0] ?? "";
  return lead + (OPENING.exec(word)?.[0] ? "" : open) + word + (/\p{P}$/u.test(word) ? "" : end);
};

/** Index of the word in `words` whose `edge` is nearest `at`, within NEAR, or -1. */
function nearest(words: Word[], at: number, edge: "start" | "end" = "start"): number {
  let best = -1;
  words.forEach((w, i) => {
    const d = Math.abs(w[edge] - at);
    const was = words[best];
    if (d < NEAR && (!was || d < Math.abs(was[edge] - at))) best = i;
  });
  return best;
}

/** The first and last of the `words` a fix is on, or undefined. */
function reach(words: Word[], f: Omit<Fix, "path" | "word">): [number, number] | undefined {
  const first = nearest(words, f.at);
  if (first < 0) return undefined;
  return [first, f.to === undefined ? first : Math.max(first, nearest(words, f.to, "end"))];
}

/**
 * `words` with a phrase the dictionary made one word as the words it was,
 * where a fix is on some of them and not on the phrase: it was made while
 * they were words of their own, so the user's hand wins (#885).
 */
function apart(words: Word[], fixes: Omit<Fix, "path" | "word">[]): Word[] {
  if (!words.some((w) => w.parts)) return words;
  const was = words.flatMap((w) => w.parts ?? w);
  const on = fixes.map((f) => {
    const [first, last] = reach(was, f) ?? [0, -1];
    return { phrase: f.to !== undefined, words: new Set(was.slice(first, last + 1)) };
  });
  return words.flatMap(
    (w) =>
      (w.parts &&
        on.some(
          (f) =>
            w.parts?.some((x) => f.words.has(x)) &&
            !(f.phrase && w.parts.every((x) => f.words.has(x))),
        ) &&
        w.parts) ||
      w,
  );
}

/** Words `first` to `last` of `words` as one, with the words they were as `parts`. */
function joined(words: Word[], first: number, last: number): Word {
  const [a, b] = [words[first] as Word, words[last] as Word];
  if (first === last) return a;
  const all = words.slice(first, last + 1);
  return {
    ...{ word: all.map((w) => w.word.trim()).join(" "), start: a.start, end: b.end },
    parts: all.flatMap((w) => w.parts ?? w),
  };
}

/** `words` with the fixes of their source put in. */
function put(words: Word[], fixes: Fix[] = []): Word[] {
  if (!fixes.length) return words;
  const out = [...apart(words, fixes)];
  // A phrase's fix last: a later one on a word of it shows only where a cut leaves that word alone.
  for (const f of [...fixes].sort((a, b) => Number("to" in a) - Number("to" in b))) {
    const on = reach(out, f);
    if (!on) continue;
    const w = joined(out, ...on);
    out.splice(on[0], on[1] - on[0] + 1, { ...w, word: dress(w.word, f.word) });
  }
  return out;
}

/** The words of source `path` with `fixes` put in, both paths absolute, as `compile` gives them. */
export const fixed = (words: Word[], fixes: Fix[] | undefined, path: string) =>
  put(
    words,
    fixes?.filter((f) => f.path === path),
  );

/**
 * Whether two paths in a project are one source. The engine's `words` resolves
 * a path from the project's folder and gives one list for every spelling of a
 * file (`a.mp4`, `./a.mp4`, absolute), so the same list is the same source.
 */
const sameSource = (words: Words, a: string, b: string) => a === b || words(a) === words(b);

/** The words a project hears: each source's, with its fixes put in. */
export const heard =
  (p: Project, words: Words): Words =>
  (path) =>
    put(
      words(path),
      p.words?.filter((f) => sameSource(words, f.path, path)),
    );

/** A fixed word as it may be written: some text, on one line. */
function written(v: unknown, what: string): string {
  const w = str(v, what).trim();
  if (!w || /[\r\n\u2028\u2029]/.test(w) || w.length > 100)
    fail(`${what} must be the word as it should read, on one line; got ${JSON.stringify(v)}`);
  if (/[{}<>*\p{Cc}]/u.test(w))
    fail(
      `${what} can't have { } < > * or a control character such as a tab, which captions can't show as written; got ${JSON.stringify(v)}`,
    );
  return w;
}

/** The project's `words`, checked. */
export const fixList = (v: unknown): Fix[] => {
  if (!Array.isArray(v)) return fail("words must be a list");
  return v.map((f, i) => {
    const o = obj(f, `words[${i}]`, ["path", "at", "to", "word"]);
    const at = num(o.at, `words[${i}].at`, 0, Number.MAX_VALUE);
    const to = maybe(o.to, (t) => num(t, `words[${i}].to`, at, Number.MAX_VALUE));
    return {
      path: str(o.path, `words[${i}].path`),
      at,
      ...(to !== undefined && { to }),
      word: written(o.word, `words[${i}].word`),
    };
  });
};

/**
 * fix_word: one heard word, quoted as `text` (one word, said once, or in
 * `clip`, or `all` the times it's said) or said `at` seconds into `clip` in
 * the finished video, reads `word` from now on. Fixing it back to what was
 * heard drops the fix.
 */
export function fixWord(p: Project, a: Record<string, unknown>, what: string, words?: Words) {
  obj(a, what, ["text", "clip", "at", "all", "word"]);
  if (!words) return fail(`${what}: fix_word needs the transcript, which only the engine has`);
  const word = written(a.word, `${what}.word`);
  const targets: { path: string; heard: Word }[] = [];
  if (a.text !== undefined) {
    if (a.at !== undefined) fail(`${what}: give text, or clip and at, not both`);
    const q = plainWords(str(a.text, `${what}.text`));
    if (!q.length) fail(`${what}.text has no words`);
    const scope = maybe(a.clip, (c) => new Set([findClip(p, c).id]));
    const said = spoken(p, heard(p, words));
    const found = places(said, q, scope);
    if (!found.length)
      fail(
        `${what}: "${a.text}" ${partOf(said, q, scope) ?? `isn't said in ${a.clip ?? "the cut"}; \`transcribe\` with the project shows the cut's words.`}`,
      );
    if (found.some((f) => f.first !== f.last))
      fail(`${what}: "${a.text}" is more than one word as heard; fix each on its own`);
    if (found.length > 1 && a.all !== true)
      fail(
        `${what}: "${a.text}" is said ${found.length} times; give its clip, or at, or all: true`,
      );
    for (const { first } of found) {
      const s = said[first] as (typeof said)[number];
      targets.push({ path: s.clip.path, heard: s.word });
    }
  } else {
    if (a.clip === undefined || a.at === undefined)
      fail(
        `${what}: give text, one word as \`transcribe\` with the project shows it, or clip and at, the seconds into that clip in the finished video it's said at`,
      );
    if (a.all === true) fail(`${what}: all goes with text; clip and at name one word`);
    const c = findClip(p, a.clip);
    const s = soundOf(p, p.clips.indexOf(c));
    const speed = c.speed ?? 1;
    const t =
      c.from + num(a.at, `${what}.at`, (s.from - c.from) / speed, (s.to - c.from) / speed) * speed;
    // The word said at that moment, or the nearest one within half a second.
    const off = (w: Word) => Math.max(0, w.start - t, t - w.end);
    const w = wordsIn(s, heard(p, words)(c.path)).sort((x, y) => off(x) - off(y))[0];
    if (!w || off(w) > 0.5) fail(`${what}: no word is said ${a.at}s into ${c.id}`);
    targets.push({ path: c.path, heard: w as Word });
  }
  for (const { path, heard: w } of targets) {
    const here = (p.words ?? []).filter((f) => sameSource(words, f.path, path));
    // Where the word is, and where it ends too if it's a phrase shown as one.
    const place = { at: w.start, ...(w.parts && { to: w.end }) };
    const said = apart(words(path), [...here, place]);
    const [first, last] = reach(said, place) ?? [-1, -1];
    // The word as Whisper heard it, before any fix: a fix back to it is no fix.
    const raw = first < 0 ? w : joined(said, first, last);
    // The fixes that land on this word, as `put` finds it: heard again, it can have moved.
    const on = (f: Fix) => {
      const [a, b] = (sameSource(words, f.path, path) && reach(said, f)) || [0, -2];
      return a <= last && b >= first;
    };
    const was = p.words?.find((f) => on(f) && (f.to === undefined) === !w.parts);
    // A phrase's fix and one on a word of it stay beside each other: the phrase's for the clips
    // that hear it whole, the word's for one cut inside it (#1161, #1165).
    const rest = (p.words ?? []).filter((f) => !on(f) || (f.to !== undefined) !== !!w.parts);
    // Back to what was heard is no fix, unless a word's fix is left: without one of its own the
    // phrase would then come apart to show it.
    const same = dress(raw.word, word).trim() === raw.word.trim() && !(w.parts && rest.some(on));
    // A fix made again keeps its path and times as first written, so versions see one fix.
    const kept = was && { at: was.at, ...(was.to !== undefined && { to: was.to }) };
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    const when = kept ?? { at: ms(raw.start), ...(w.parts && { to: ms(raw.end) }) };
    p.words = same ? rest : [...rest, { path: was?.path ?? path, ...when, word }];
  }
  if (!p.words?.length) delete p.words;
}

/**
 * relink: every clip, insert, sound and fixed word that names the source
 * `from` names `to` instead (#608). A fixed word is found by its source's
 * path, so a `set` of the clip's path alone would leave its fixes behind.
 */
export function relink(p: Project, a: Record<string, unknown>, what: string) {
  obj(a, what, ["from", "to"]);
  const from = str(a.from, `${what}.from`);
  const to = str(a.to, `${what}.to`);
  const named = [...p.clips, ...p.inserts, ...p.audio, ...(p.words ?? [])].filter(
    (x) => x.path === from,
  );
  if (!named.length) fail(`${what}: nothing in the project names ${from}`);
  for (const x of named) x.path = to;
}

/** What changed in the fixed words between two versions, with where each word is said. */
export function fixChanges(a: Fix[] = [], b: Fix[] = []) {
  // A phrase and its first word start together.
  const key = (f: Fix) => `${f.path}\n${f.at}${f.to === undefined ? "" : "\nphrase"}`;
  const was = new Map(a.map((f) => [key(f), f]));
  const now = new Map(b.map((f) => [key(f), f]));
  const said = (f: Fix, text: string, verb: string) => ({
    text,
    shot: { path: f.path, t: f.at },
    what: { noun: "word", id: key(f), verb },
  });
  return [
    ...[...now]
      .filter(([k, f]) => was.get(k)?.word !== f.word || was.get(k)?.to !== f.to)
      .map(([, f]) => said(f, `A word in the captions now reads "${f.word}"`, "fixed")),
    ...[...was]
      .filter(([k]) => !now.has(k))
      .map(([, f]) => said(f, `"${f.word}" reads as heard again`, "put back")),
  ];
}

/**
 * Every word in the cut, a line each, tab between the fields: its time in the
 * finished video, its clip, the seconds into that clip it's said at (its
 * middle, so fix_word's `clip` and `at` name it and no word beside it) and the
 * word, fixes put in. The workspace reads it to fix a word by hand (#408).
 */
export function wordList(p: Project, file: string, words: Words): string {
  const { at } = starts(p);
  const lines = [`${file}: every word in the cut: time, clip, at (seconds into the clip), word`];
  p.clips.forEach((c, i) => {
    // The words of its sound, as captions show them: a J or L cut moves it off the picture.
    for (const w of wordsIn(soundOf(p, i), heard(p, words)(c.path))) {
      // Not rounded: rounded up, the last word's `at` could land past the clip's end.
      const into = ((w.start + w.end) / 2 - c.from) / (c.speed ?? 1);
      lines.push([stamp((at.get(c.id) ?? 0) + into), c.id, into, w.word.trim()].join("\t"));
    }
  });
  return lines.join("\n");
}

/** The stretch of the source clip `i`'s sound comes from, as `compile` has it. Before its picture's `from`, `at` is below 0. */
function soundOf(p: Project, i: number) {
  const c = p.clips[i] as Project["clips"][number];
  const speed = c.speed ?? 1;
  return { from: c.from - (c.lead ?? 0) * speed, to: c.to - (p.clips[i + 1]?.lead ?? 0) * speed };
}
