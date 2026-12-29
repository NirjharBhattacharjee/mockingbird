/** How an arm did, from what's left of each fault, and the bar it has to meet, set before anything was run (evals/README.md). */
import { type Mean, mean, type Vote } from "../blind/score.ts";
import type { Fault } from "./fault.ts";
import type { Cast } from "./measure.ts";

export type Row = {
  project: string;
  id: string;
  video: string;
  label: string;
  pair?: string;
  fault: Fault;
  /** What's left of the cast (or was put in), and how far the light is from where the same engine puts the clean clip. */
  cast: Cast;
  light: number;
  other: boolean;
  /** Its middle, the frame that's judged, isn't in the project any more: a miss, whatever it was. */
  gone?: boolean;
};
export type Used = {
  project: string;
  calls: number;
  pictures: number;
  things: number;
  doubts: number;
  white: number;
};
export type Arm = { name: string; rows: Row[]; used: Used[] };

/** Nearer than this is right, in stops. */
export const NEAR = { warm: 0.35, green: 0.13, light: 0.5 };
/** Two jumps nearer than this, in tolerances, are the same. */
const SAME = 0.1;

type Kind = "cast" | "exposure" | "alone";
export const kindOf = ({ fault: f }: { fault: Fault }): Kind =>
  f.warm || f.green ? "cast" : f.exposure ? "exposure" : "alone";
const castOk = ({ cast }: Row) =>
  Math.abs(cast.warm) <= NEAR.warm && Math.abs(cast.green) <= NEAR.green;
const lightOk = ({ light }: Row) => Math.abs(light) <= NEAR.light;
/** A fault that's put right, or a clip left alone that wasn't moved. */
export const right = (r: Row) => {
  if (r.gone) return false;
  const kind = kindOf(r);
  return kind === "cast" ? castOk(r) : kind === "exposure" ? lightOk(r) : castOk(r) && lightOk(r);
};
/** How big a cast is, in tolerances: a stop of green shows more than a stop of warmth. */
const size = ({ warm, green }: Cast) =>
  Math.max(Math.abs(warm) / NEAR.warm, Math.abs(green) / NEAR.green);

/** The jump at the cut between a place's two clips, in tolerances. */
export function jumps({ rows }: Arm): Map<string, number> {
  const pairs = Map.groupBy(
    rows.filter((r) => r.pair),
    (r) => `${r.project} ${r.pair}`,
  );
  return new Map(
    [...pairs].flatMap(([name, [a, b]]) =>
      a && b
        ? [
            [
              name,
              Math.hypot(
                (a.cast.warm - b.cast.warm) / NEAR.warm,
                (a.cast.green - b.cast.green) / NEAR.green,
                (a.light - b.light) / NEAR.light,
              ),
            ] as const,
          ]
        : [],
    ),
  );
}

const over = (rows: Row[], of: (r: Row) => number): Mean =>
  mean(
    rows.map((r) => ({ video: r.video, rank: [], verdict: { x: of(r) } })),
    (v) => v.verdict.x as number,
  );
const ranged = ([m, from, to]: Mean) => `${m.toFixed(2)} (${from.toFixed(2)} to ${to.toFixed(2)})`;
const share = (rows: Row[]) => {
  if (!rows.length) return "none";
  const [, from, to] = over(rows, (r) => +right(r));
  const n = rows.filter(right).length;
  return `${n} of ${rows.length} (${Math.round(100 * from)} to ${Math.round(100 * to)}%)`;
};

const worst = (rows: Row[]) =>
  rows
    .filter((r) => kindOf(r) === "cast")
    .reduce<Row | undefined>((a, r) => (a && size(a.cast) >= size(r.cast) ? a : r), undefined);
const castWords = ({ warm, green }: Cast) => `${warm.toFixed(2)} warm, ${green.toFixed(2)} green`;

/** One table an arm. Ranges are 95%, over videos. */
export function table(arm: Arm): string {
  const of = (k: Kind) => arm.rows.filter((r) => kindOf(r) === k);
  const [cast, light, alone] = [of("cast"), of("exposure"), of("alone")];
  const line = (what: string, rows: Row[], v: (r: Row) => number) =>
    rows.length ? [`| ${what} | ${ranged(over(rows, (r) => Math.abs(v(r))))} |`] : [];
  const bad = worst(arm.rows);
  const jump = [...jumps(arm).values()];
  const sum = (k: "calls" | "pictures" | "things" | "doubts" | "white") =>
    arm.used.reduce((n, u) => n + u[k], 0);
  const busy = arm.used.filter((u) => u.calls > 8).map((u) => `${u.project} (${u.calls})`);
  const other = arm.rows.filter((r) => r.other).map((r) => `${r.project} ${r.id}`);
  const gone = arm.rows.filter((r) => r.gone).map((r) => `${r.project} ${r.id}`);
  return [
    `## ${arm.name}`,
    "",
    "| What | Number |",
    "|---|---|",
    `| Casts put right | ${share(cast)} |`,
    ...line("Warmth left, stops", cast, (r) => r.cast.warm),
    ...line("Green left, stops", cast, (r) => r.cast.green),
    `| The worst cast left | ${bad ? `${castWords(bad.cast)}, ${bad.project} ${bad.id}` : "none"} |`,
    `| Too dark, put right | ${share(light.filter((r) => r.fault.exposure < 0))} |`,
    `| Too bright, put right | ${share(light.filter((r) => r.fault.exposure > 0))} |`,
    ...line("Light left, stops", light, (r) => r.light),
    `| Good clips not moved | ${share(alone.filter((r) => r.label === "neutral"))} |`,
    `| Coloured clips not moved | ${share(alone.filter((r) => r.label === "coloured"))} |`,
    ...line("Warmth put in or taken out of them", alone, (r) => r.cast.warm),
    ...line("Light moved in them", alone, (r) => r.light),
    ...(jump.length
      ? [
          `| Jump between two clips of a place, in tolerances | ${(jump.reduce((a, b) => a + b, 0) / jump.length).toFixed(2)}, the worst ${Math.max(...jump).toFixed(2)} |`,
        ]
      : []),
    `| Tool calls and pictures a project | ${arm.used.map((u) => `${u.project}: ${u.calls}, ${u.pictures}`).join("; ")} |`,
    `| Projects over 8 calls | ${busy.join(", ") || "none"} |`,
    `| Things measured, with a doubt, and only near white | ${sum("things")}, ${sum("doubts")}, ${sum("white")} |`,
    ...(gone.length ? [`| Taken out by the agent, so a miss | ${gone.join(", ")} |`] : []),
    ...(other.length ? [`| Coloured by something this can't read | ${other.join(", ")} |`] : []),
  ].join("\n");
}

type Met = { what: string; met: boolean | undefined; numbers: string };
/** The five parts of the bar: `now` against `was`, and the judge's votes, if there are any yet. */
export function bar(was: Arm, now: Arm, votes: Vote[]): Met[] {
  const fixed = (a: Arm) => a.rows.filter((r) => kindOf(r) !== "alone" && right(r)).length;
  const moved = (a: Arm) => a.rows.filter((r) => kindOf(r) === "alone" && !right(r)).length;
  const [f, g] = [fixed(was), fixed(now)];
  const [m, n] = [moved(was), moved(now)];
  const [a, b] = [worst(was.rows), worst(now.rows)];
  const before = jumps(was);
  const cuts = [...jumps(now)].map(([k, v]) => v - (before.get(k) ?? v));
  const [less, more] = [cuts.filter((d) => d < -SAME).length, cuts.filter((d) => d > SAME).length];
  const up = votes.filter((v) => v.rank.indexOf(now.name) < v.rank.indexOf(was.name)).length;
  const words = `${was.name} then ${now.name}`;
  return [
    {
      what: "Faults put right: at least four thirds as many, and four more",
      ...{ met: g >= (4 / 3) * f && g >= f + 4, numbers: `${f}, ${g} (${words})` },
    },
    {
      what: "Clips left alone that were moved: at most one more",
      ...{ met: n <= m + 1, numbers: `${m}, ${n}` },
    },
    {
      what: "The worst cast left: no bigger",
      met: size(b?.cast ?? { warm: 0, green: 0 }) <= size(a?.cast ?? { warm: 0, green: 0 }),
      numbers: [a, b].map((r) => (r ? castWords(r.cast) : "none")).join("; "),
    },
    {
      what: "The cut between two clips of a place jumps less on more pairs than it jumps more",
      ...{ met: less > more, numbers: `less on ${less}, more on ${more}, of ${cuts.length}` },
    },
    {
      what: "The judge puts it over on at least eight more clips than under",
      met: votes.length ? up - (votes.length - up) >= 8 : undefined,
      numbers: votes.length ? `over on ${up}, under on ${votes.length - up}` : "no answers yet",
    },
  ];
}

export const barTable = (all: Met[]) =>
  [
    "| The bar | Met | Numbers |",
    "|---|---|---|",
    ...all.map(
      (p) =>
        `| ${p.what} | ${p.met === undefined ? "not yet" : p.met ? "yes" : "no"} | ${p.numbers} |`,
    ),
  ].join("\n");
