/**
 * Which clips go in which project, and what's planted in each: pure, and the
 * same for the same labels and seed. The counts are the test's
 * (evals/README.md) and were set before anything was run.
 */
import { random } from "../../packages/grade/src/stats.ts";
import { shuffled } from "../blind/index.ts";
import { type Fault, NONE } from "./fault.ts";
import type { Agreed } from "./labels.ts";

export type Slot = {
  /** What it's called in the project, and the clip it is. */
  id: string;
  from: string;
  label: "neutral" | "coloured";
  /** It has white or burnt parts, so it's never made too dark (`isBright`). */
  bright?: boolean;
  /** The video it and the clip next to it are both from. */
  pair?: string;
};
export type Clip = Slot & { fault: Fault };
export type Project<T = Clip> = { name: string; clips: T[] };
type Counts = {
  projects: number;
  coloured: number;
  cast: number;
  under: number;
  over: number;
};

export const EACH = 6;
/** The ones that are run, and the ones kept for a rerun. */
export const SETS = {
  run: { projects: 8, coloured: 10, cast: 16, under: 6, over: 6 },
  held: { projects: 4, coloured: 5, cast: 8, under: 3, over: 3 },
} satisfies Record<string, Counts>;
export type SetName = keyof typeof SETS;
const NAMES = Object.keys(SETS) as SetName[];
/** The least of `run`'s projects that hold two clips of one place. */
const PLACES = 6;

/** The least and the most of each, in stops. */
const SIZES = { warm: [0.4, 1.5], green: [0.15, 0.5], under: [1, 2], over: [0.7, 1.5] } as const;
/** What a cast is of, in turn: which way each part goes. */
const CASTS: { warm?: number; green?: number }[] = [
  ...[{ warm: 1 }, { warm: -1 }, { green: 1 }, { warm: 1, green: 1 }],
  ...[{ warm: -1 }, { warm: 1 }, { green: -1 }, { warm: -1, green: -1 }],
];

export const faulty = ({ fault: f }: { fault: Fault }) => !!(f.warm || f.green || f.exposure);

/**
 * The twelve projects without their faults. A video whose two clips are one
 * place, both neutral, can go in as two files next to each other, one such
 * place a project. Any other video gives one clip. What the judges didn't
 * agree is neutral or coloured stays out.
 */
export function projects(videos: Agreed[], seed = 1229): Record<SetName, Project<Slot>[]> {
  const kinds = { place: [] as string[][], neutral: [] as string[][], coloured: [] as string[][] };
  for (const { clips, same } of shuffled(videos, seed)) {
    const of = (l: string) => clips.filter((c) => c.label === l).map((c) => c.id);
    const [neutral, coloured] = [of("neutral"), of("coloured")];
    // Coloured light is the scarcer, so a video that has some goes in for that.
    if (coloured.length) kinds.coloured.push(coloured);
    else if (same && neutral.length === 2) kinds.place.push(neutral);
    else if (neutral.length) kinds.neutral.push(neutral);
  }
  const all = NAMES.reduce((n, k) => n + SETS[k].projects, 0);
  // More places than projects: the rest give one clip each.
  kinds.neutral.push(...kinds.place.splice(all));
  const have = `${kinds.place.length} places, ${kinds.neutral.length} other neutral videos and ${kinds.coloured.length} coloured`;
  if (kinds.place.length < PLACES)
    throw new Error(`${PLACES} places are needed; there are ${have}.`);
  let n = 0;
  const deal = (name: SetName): Project<Slot>[] => {
    const set = SETS[name];
    const groups: Omit<Slot, "id">[][][] = Array.from({ length: set.projects }, () => {
      const two = kinds.place.shift();
      return two
        ? [two.map((from) => ({ from, label: "neutral", pair: from.split("-")[0] as string }))]
        : [];
    });
    const put = (g: (typeof groups)[number], label: Slot["label"]) => {
      const [from] = kinds[label].shift() ?? [];
      if (!from) throw new Error(`Too few ${label} clips for ${all} projects: there were ${have}.`);
      g.push([{ from, label }]);
    };
    for (let i = 0; i < set.coloured; i++)
      put(groups[i % set.projects] as (typeof groups)[number], "coloured");
    for (const g of groups) while (g.flat().length < EACH) put(g, "neutral");
    return groups.map((g) => {
      n++;
      const clips = shuffled(g, seed + n).flat();
      return { name: `p${n}`, clips: clips.map((c, k) => ({ id: `c${k + 1}`, ...c })) };
    });
  };
  return { run: deal("run"), held: deal("held") };
}

/** `set`'s projects with their faults: another `seed` plants others, in other clips. */
export function plant(some: Project<Slot>[], set: SetName, seed: number): Project[] {
  const r = random(seed);
  const size = ([least, most]: readonly [number, number]) =>
    Number((least + r() * (most - least)).toFixed(2));
  const { cast, under, over } = SETS[set];
  const start = Math.floor(r() * CASTS.length);
  const faults: Fault[] = [
    ...Array.from({ length: cast }, (_, i) => {
      const { warm = 0, green = 0 } = CASTS[(start + i) % CASTS.length] ?? {};
      return {
        ...NONE,
        warm: warm && warm * size(SIZES.warm),
        green: green && green * size(SIZES.green),
      };
    }),
    ...Array.from({ length: under }, () => ({ ...NONE, exposure: -size(SIZES.under) })),
    ...Array.from({ length: over }, () => ({ ...NONE, exposure: size(SIZES.over) })),
  ];
  // One of each place, then clips on their own, always from the project with the fewest.
  const chosen = some.map(({ clips }) => {
    const two = clips.filter((c) => c.pair);
    return two.length ? [two[r() < 0.5 ? 0 : 1] as Slot] : [];
  });
  const open = some.map(({ clips }, i) =>
    shuffled(
      clips.filter((c) => c.label === "neutral" && !c.pair),
      seed + i,
    ),
  );
  while (chosen.flat().length < faults.length) {
    const next = chosen
      .map((c, i) => ({ i, n: c.length, tie: r() }))
      .filter(({ i }) => open[i]?.length)
      .sort((a, b) => a.n - b.n || a.tie - b.tie)[0];
    if (!next) throw new Error("Too few neutral clips to plant every fault in.");
    chosen[next.i]?.push(open[next.i]?.pop() as Slot);
  }
  // Those that can take it are made too dark first, then the rest get what's left.
  const all = shuffled(chosen.flat(), seed);
  const dark = all.filter((c) => !c.bright).slice(0, under);
  if (dark.length < under) throw new Error(`Too few clips without white parts to darken ${under}.`);
  const rest = all.filter((c) => !dark.includes(c));
  const lights = faults.filter((f) => f.exposure >= 0);
  const given = new Map([
    ...dark.map((c, i) => [c, faults.filter((f) => f.exposure < 0)[i]] as const),
    ...rest.map((c, i) => [c, lights[i]] as const),
  ]);
  return some.map(({ name, clips }) => ({
    name,
    clips: clips.map((c) => ({ ...c, fault: given.get(c) ?? NONE })),
  }));
}
