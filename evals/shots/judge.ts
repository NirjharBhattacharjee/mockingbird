/** The blind judging: three judges see every row's clip of a shot side by side, under shuffled letters. */
import { chmodSync, copyFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claude } from "../../packages/agents/src/index.ts";
import { random } from "../../packages/grade/src/stats.ts";
import { box, boxEnv, closeRoot, openRoot, startOf } from "./box.ts";
import { pictures } from "./pictures.ts";
import { JUDGES, numbered, POINTS, ROWS, SHOTS } from "./shots.ts";
import type { Judging, Store } from "./store.ts";

const TRIES = 3;
/** How long one try may take: ten times what a judging in the test did. */
const LIMIT_MS = 10 * 60_000;

/** Asks one judge, in a folder that holds the pictures and nothing else. */
export type AskJudge = (o: {
  root: string;
  dir: string;
  model: string;
  text: string;
}) => Promise<{ said: string; costUsd?: number }>;

const briefFor = (shot: string, letters: string[]) => `\
You're a film director and VFX supervisor judging 3D shots blind. The brief was a 3-second shot, drawn entirely by code: "${SHOTS[shot]}" Real depth and clear light, not a dark scene. No text, logos or brands.

This folder has clips ${letters.join(", ")}. For each clip, \`X.jpg\` is a sheet: the first two rows are 8 frames spread across the whole clip in order, and the last row is 4 frames one after the other, to judge motion. \`X-full.jpg\` is one frame at full size.

Read every picture first. Then score each clip from 1 to 10 on these five, using the whole scale:
${numbered}

Then rank all the clips from best to worst, with no ties. Judge only what you see. Don't guess how a clip was made, and look at nothing but the pictures named above.

Answer with only this JSON: {"scores":{"A":[1,2,3,4,5]},"rank":["A"],"why":{"A":"under 25 words"}}`;

/** `list` in an order that `seed` fixes. */
export function shuffled<T>(list: T[], seed: string): T[] {
  const next = random(Bun.hash.crc32(seed));
  const keyed = list.map((item) => [next(), item] as const);
  return keyed.sort((a, b) => a[0] - b[0]).map(([, item]) => item);
}

type Said = Pick<Judging, "scores" | "rank" | "why">;

/** A judge's answer, or why it can't be used. */
export function parse(said: string, letters: string[]): Said {
  const json = said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1);
  const { scores = {}, rank = [], why = {} } = JSON.parse(json) as Partial<Said>;
  const want = [...letters].sort().join();
  if (Object.keys(scores).sort().join() !== want || [...rank].sort().join() !== want) {
    throw new Error(`the letters aren't ${want}`);
  }
  const fine = (n: unknown) => typeof n === "number" && n >= 1 && n <= 10;
  for (const five of Object.values(scores)) {
    if (!Array.isArray(five) || five.length !== POINTS.length || !five.every(fine)) {
      throw new Error("each clip needs five scores from 1 to 10");
    }
  }
  return { scores, rank, why };
}

/** The rows to compare for a shot: the test's clip, and each row that has drawn it or failed to. */
export const rowsOf = (s: Store, shot: string) => [
  "test",
  ...ROWS.filter((row) => s.drawn(row, shot)),
];
/** Whether judge `n` still has to see `shot`: not yet, or before a row was added. */
export const unjudged = (s: Store, shot: string, n: number) =>
  s.judged(shot, n)?.rows.join() !== rowsOf(s, shot).join();

export async function judgeShot(
  s: Store,
  shot: string,
  n: number,
  testClip: string,
  ask: AskJudge,
  limitMs = LIMIT_MS,
): Promise<void> {
  const rows = rowsOf(s, shot);
  // A row with no clip isn't shown. It loses: last, with the lowest score.
  const [shown, lost] = [
    rows.filter((row) => row === "test" || s.drawn(row, shot)?.clip),
    rows.filter((row) => row !== "test" && !s.drawn(row, shot)?.clip),
  ];
  const order = shuffled(shown, `${shot}/${n}`);
  const letters = order.map((_, i) => String.fromCharCode(65 + i));
  const named = (letter: string) => order[letters.indexOf(letter)] as string;
  const model = JUDGES[n] as string;
  let [costUsd, last] = [0, ""];
  for (let tries = 0; tries < TRIES; tries++) {
    const root = openRoot(); // a new one each time: the last judge could change what was in his
    try {
      const dir = join(root, "clips");
      mkdirSync(dir);
      for (const [i, row] of order.entries()) {
        const to = join(dir, letters[i] as string);
        await pictures(row === "test" ? testClip : s.clip(row, shot), to);
        mkdirSync(dirname(s.picture(row, shot)), { recursive: true });
        copyFileSync(`${to}-full.jpg`, s.picture(row, shot));
      }
      const a = await inTime(ask({ root, dir, model, text: briefFor(shot, letters) }), limitMs);
      if (!a) {
        last = `no answer after ${Math.round(limitMs / 60_000)} minutes`;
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
      const renamed = <T>(o: Record<string, T>) =>
        Object.fromEntries(Object.entries(o).map(([letter, v]) => [named(letter), v]));
      const worst = Object.fromEntries(lost.map((row) => [row, POINTS.map(() => 1)]));
      s.saveJudged(shot, n, {
        ...{ judge: model, rows, scores: { ...renamed(said.scores), ...worst } },
        ...{ rank: [...said.rank.map(named), ...lost], why: renamed(said.why), costUsd },
      });
      return;
    } finally {
      closeRoot(root);
    }
  }
  throw new Error(`Judge ${n + 1} gave no answer that can be used for ${shot}: ${last}.`);
}

/** What `answer` gives, or nothing when it takes longer than `ms`. Closing its folder ends it. */
export async function inTime<T>(answer: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: Timer | undefined;
  const late = new Promise<undefined>((done) => {
    timer = setTimeout(done, ms);
  });
  answer.catch(() => {}); // ended after it was late, it fails
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A text in the start script's language, Perl. */
const quoted = (s: string) => `'${s.replaceAll(/['\\]/g, "\\$&")}'`;

const TOKEN = "EVAL_SHOTS_TOKEN";

/**
 * Starts `program` in the box with an environment of its own. The sign-in goes from one
 * environment to the other, so it's never in a file or among a program's arguments.
 */
export function startScript(root: string, program: string): string {
  const env = { ...boxEnv(root), DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_ENTRYPOINT: "sdk-ts" };
  const pairs = Object.entries(env).map(([k, v]) => `${k} => ${quoted(v)}`);
  const command = [...box(root, [dirname(realpathSync(program))]), program].map(quoted);
  return `#!/usr/bin/perl
%ENV = (${pairs.join(", ")}, CLAUDE_CODE_OAUTH_TOKEN => $ENV{${TOKEN}});
my @start = (${command.join(", ")}, @ARGV);
exec { $start[0] } @start or die "$start[0]: $!\\n";
`;
}

/** The real judge: the user's own `claude`, in the box, with no to every tool that asks. */
export function claudeJudge(program: string, token: string): AskJudge {
  if (process.env.CI || process.env.NODE_ENV === "test") {
    throw new Error("A real judge is never started in CI or by a test.");
  }
  return async ({ root, dir, model, text }) => {
    const file = startOf(root);
    writeFileSync(file, startScript(root, program));
    chmodSync(file, 0o755);
    process.env[TOKEN] = token;
    const session = claude({ program: file }).start({ dir, model });
    const costs = new Map<string, number>();
    let said = "";
    for await (const e of session.send({ text })) {
      if (e.type === "text") said += e.delta;
      if (e.type === "question") session.answer(e.id, { allow: false });
      if (e.type === "usage") costs.set(e.model, e.costUsd ?? 0);
      if (e.type === "done" && e.reason !== "finished") {
        throw new Error(`A judge couldn't answer: ${e.error ?? e.reason}`);
      }
    }
    return { said, costUsd: [...costs.values()].reduce((a, b) => a + b, 0) };
  };
}
