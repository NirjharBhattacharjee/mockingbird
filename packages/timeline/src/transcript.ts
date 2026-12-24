import { basename } from "node:path";
import type { Gaps, Words } from "./cut-words.ts";
import { SENTENCE_END, wordsIn } from "./cut-words.ts";
import { heard } from "./fixes.ts";
import { step } from "./ops.ts";
import { short, stamp, starts } from "./outline.ts";
import type { Obj } from "./read.ts";
import type { Project } from "./types.ts";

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
      if (SENTENCE_END.test(w.word) || line.length >= 25) {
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
