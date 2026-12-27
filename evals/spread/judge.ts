/** The blind judging: a judge sees both versions' openings of one brief, under shuffled letters. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { closeRoot, openRoot } from "../shots/box.ts";
import { type AskJudge, inTime, shuffled } from "../shots/judge.ts";
import { BRIEFS, JUDGES, POINTS } from "./briefs.ts";
import { strip } from "./pictures.ts";
import type { Judging, Store } from "./store.ts";

const TRIES = 3;
const LIMIT_MS = 10 * 60_000;

const briefFor = (brief: string, letters: string[]) => `\
You're judging the first six seconds of videos, blind. They're all openings for the same talk, drawn as motion graphics: "${BRIEFS[brief]}"

This folder has openings ${letters.join(", ")}. \`X.jpg\` is six stills of opening X in order, left to right, then the next row.

Read every picture first. Then group the openings by idea: give two the same group number only when they'd be described as the same idea (the same central image or device), whatever their colours or type.

Then score each from 1 to 5 on these, in this order:
1. Fit: it belongs to this talk
2. Legible: every word can be read in time
3. Craft: design and finish
4. Would keep watching

Judge only what you see. Don't guess how an opening was made, and look at nothing but the pictures named above.

Answer with only this JSON: {"ideas":{"A":1,"B":2},"scores":{"A":[1,2,3,4],"B":[1,2,3,4]}}`;

type Said = Pick<Judging, "ideas" | "scores">;

/** A judge's answer, or why it can't be used. */
export function parse(said: string, letters: string[]): Said {
  const json = said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1);
  const { ideas = {}, scores = {} } = JSON.parse(json) as Partial<Said>;
  const want = [...letters].sort().join();
  if (Object.keys(ideas).sort().join() !== want || Object.keys(scores).sort().join() !== want) {
    throw new Error(`the letters aren't ${want}`);
  }
  if (!Object.values(ideas).every(Number.isInteger)) throw new Error("a group is a whole number");
  const fine = (n: unknown) => typeof n === "number" && n >= 1 && n <= 5;
  for (const four of Object.values(scores)) {
    if (!Array.isArray(four) || four.length !== POINTS.length || !four.every(fine)) {
      throw new Error("each opening needs four scores from 1 to 5");
    }
  }
  return { ideas, scores };
}

/** `ids` are the runs with a clip, as `version/brief-n`. */
export async function judgeBrief(
  s: Store,
  brief: string,
  n: number,
  ids: string[],
  ask: AskJudge,
): Promise<void> {
  const model = JUDGES[n] as string;
  if (!ids.length) {
    s.saveJudged(brief, n, { judge: model, clips: ids, ideas: {}, scores: {} });
    return;
  }
  const order = shuffled(ids, `${brief}/${n}`);
  const letters = order.map((_, i) => String.fromCharCode(65 + i));
  let [costUsd, last] = [0, ""];
  for (let tries = 0; tries < TRIES; tries++) {
    const root = openRoot(); // a new one each time: the last judge could change what was in it
    try {
      const dir = join(root, "clips");
      mkdirSync(dir);
      for (const [i, id] of order.entries()) {
        await strip(s.clip(id), join(dir, `${letters[i]}.jpg`), 3);
      }
      const a = await inTime(ask({ root, dir, model, text: briefFor(brief, letters) }), LIMIT_MS);
      if (!a) {
        last = `no answer after ${LIMIT_MS / 60_000} minutes`;
        continue;
      }
      costUsd += a.costUsd ?? 0;
      let said: Said;
      try {
        said = parse(a.said, letters);
      } catch (e) {
        last = (e as Error).message;
        continue;
      }
      const named = <T>(o: Record<string, T>) =>
        Object.fromEntries(
          Object.entries(o).map(([letter, v]) => [order[letters.indexOf(letter)] as string, v]),
        );
      s.saveJudged(brief, n, {
        ...{ judge: model, clips: ids, ideas: named(said.ideas), scores: named(said.scores) },
        costUsd,
      });
      return;
    } finally {
      closeRoot(root);
    }
  }
  throw new Error(`Judge ${n + 1} gave no answer that can be used for ${brief}: ${last}.`);
}
