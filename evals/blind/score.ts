/**
 * What blind judges said, counted (evals/README.md). A video counts once
 * however many of its stills were judged: two pictures of one place aren't
 * two opinions, so the ranges are found by drawing the videos over again.
 */
import { quantiles, random } from "../../packages/grade/src/stats.ts";

/** One sheet's answer: the versions best first, and what the judge would do with each (2 deliver, 1 fix, 0 send back). */
export type Vote = { video: string; rank: string[]; verdict: Record<string, number> };
/** A mean and the range it's in 95 times in 100. */
export type Mean = [mean: number, from: number, to: number];

const DRAWS = 4000;

export function mean(votes: Vote[], of: (v: Vote) => number): Mean {
  const by = new Map<string, [sum: number, n: number]>();
  for (const v of votes) {
    const [sum, n] = by.get(v.video) ?? [0, 0];
    by.set(v.video, [sum + of(v), n + 1]);
  }
  const videos = [...by.values()];
  const over = (all: [number, number][]) =>
    all.reduce((a, [sum]) => a + sum, 0) / all.reduce((a, [, n]) => a + n, 0);
  const r = random(1223);
  const draws = Array.from({ length: DRAWS }, () =>
    over(videos.map(() => videos[Math.floor(r() * videos.length)] as [number, number])),
  );
  const [from, to] = quantiles(draws, [0.025, 0.975]) as [number, number];
  return [over(videos), from, to];
}

/** How often `a` was put above `b`. */
export const beats = (votes: Vote[], a: string, b: string): Mean =>
  mean(votes, (v) => +(v.rank.indexOf(a) < v.rank.indexOf(b)));

const pct = ([m, from, to]: Mean) =>
  `${Math.round(100 * m)}% (${Math.round(100 * from)} to ${Math.round(100 * to)})`;

/** Two Markdown tables: how often `us` beat each of the others, and how each one did. */
export function report(votes: Vote[], us: string): string {
  const names = [...new Set(votes.flatMap((v) => v.rank))];
  const place = new Map(names.map((n) => [n, mean(votes, (v) => v.rank.indexOf(n) + 1)]));
  names.sort((a, b) => (place.get(a) as Mean)[0] - (place.get(b) as Mean)[0]);
  const last = (names.length - 1).toString();
  return [
    `${new Set(votes.map((v) => v.video)).size} videos, ${votes.length} stills. 95% ranges in brackets.`,
    "",
    `| Against | ${us} was ranked higher |`,
    "|---|---|",
    ...names.filter((n) => n !== us).map((n) => `| ${n} | ${pct(beats(votes, us, n))} |`),
    "",
    "| Version | Mean place | First | Last | Deliver as it is | Send back |",
    "|---|---|---|---|---|---|",
    ...names.map((n) => {
      const [m, from, to] = place.get(n) as Mean;
      const share = (of: (v: Vote) => boolean) =>
        `${Math.round(100 * mean(votes, (v) => +of(v))[0])}%`;
      return [
        `| ${n} | ${m.toFixed(2)} (${from.toFixed(2)} to ${to.toFixed(2)})`,
        share((v) => v.rank[0] === n),
        share((v) => v.rank.indexOf(n) === Number(last)),
        pct(mean(votes, (v) => +(v.verdict[n] === 2))),
        `${share((v) => v.verdict[n] === 0)} |`,
      ].join(" | ");
    }),
  ].join("\n");
}

type Answer = { rank: string; verdict: Record<string, number> };

/** A judge's answers read with the key (`sheet: [clip, ...versions as lettered]`, a clip being `video-n`). An answer that isn't whole is said, and left out. */
export function votesOf(
  key: Record<string, string[]>,
  answers: Record<string, Answer>,
  bad: (sheet: string) => void = () => {},
): Vote[] {
  return Object.entries(answers).flatMap(([sheet, { rank, verdict }]) => {
    const [clip = "", ...order] = key[sheet] ?? [];
    const [video] = clip.split("-");
    const name = (letter: string) => order[letter.charCodeAt(0) - 65] ?? "";
    const ranked = [...String(rank)].map(name);
    if (!video || new Set(ranked).size !== order.length || ranked.includes("")) {
      bad(sheet);
      return [];
    }
    const said = Object.entries(verdict ?? {}).map(([letter, v]) => [name(letter), v]);
    return [{ video, rank: ranked, verdict: Object.fromEntries(said) }];
  });
}

/** Votes as lines to keep, one a video: `test<tab>video<tab>natural2 apple1 ...|...`, best first, each with its verdict. */
export const kept = (test: string, votes: Vote[]): string =>
  [...Map.groupBy(votes, (v) => v.video)]
    .map(([video, some]) => {
      const each = some.map((v) => v.rank.map((n) => `${n}${v.verdict[n]}`).join(" "));
      return `${test}\t${video}\t${each.join("|")}\n`;
    })
    .join("");

/** The tests in lines `kept` wrote. A video in two tests counts as two. */
export function read(text: string): Map<string, Vote[]> {
  const out = new Map<string, Vote[]>();
  for (const line of text.split("\n").filter(Boolean)) {
    const [test = "", video = "", stills = ""] = line.split("\t");
    const votes = stills.split("|").map((s) => {
      const each = s.split(" ").map((t) => [t.slice(0, -1), Number(t.slice(-1))] as const);
      return { video, rank: each.map(([n]) => n), verdict: Object.fromEntries(each) };
    });
    out.set(test, [...(out.get(test) ?? []), ...votes]);
  }
  return out;
}
