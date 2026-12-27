/** The table: for each version, the different ideas in each brief and the judges' mean scores. */
import { join } from "node:path";
import { save } from "../shots/store.ts";
import { BRIEFS, JUDGES, POINTS, VERSIONS, type Version } from "./briefs.ts";
import type { Judging, Settings, Store } from "./store.ts";

const mean = (list: number[]) =>
  list.length ? (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1) : "-";

export function table(s: Store, settings: Settings, runs: number): string {
  const names = Object.keys(BRIEFS);
  const judged = (brief: string) =>
    [...JUDGES.keys()].flatMap((n) => s.judged(brief, n) ?? ([] as Judging[]));
  const row = (version: Version) => {
    const own = (id: string) => id.startsWith(`${version}/`);
    const ideas = names.map((brief) => {
      const counts = judged(brief).map(
        (j) => new Set(Object.entries(j.ideas).flatMap(([id, g]) => (own(id) ? [g] : []))).size,
      );
      return mean(counts);
    });
    const scores = POINTS.map((_, point) =>
      mean(
        names.flatMap((brief) =>
          judged(brief).flatMap((j) =>
            Object.entries(j.scores).flatMap(([id, four]) => (own(id) ? [four[point] ?? 0] : [])),
          ),
        ),
      ),
    );
    const drawn = names.flatMap((brief) =>
      Array.from({ length: runs }, (_, i) => s.drawn(`${version}/${brief}-${i + 1}`)),
    );
    const made = drawn.filter((d) => d?.clip).length;
    const minutes = mean(drawn.flatMap((d) => (d ? [d.minutes] : [])));
    const usd = drawn.reduce((sum, d) => sum + (d?.costUsd ?? 0), 0);
    return `| ${[`${version} (${settings[version].slice(0, 8)})`, ...ideas, ...scores, `${made} of ${drawn.length}`, minutes, `$${usd.toFixed(2)}`].join(" | ")} |`;
  };
  const head = [
    "Version",
    ...names.map((brief) => `Different ideas out of ${runs}, ${brief}`),
    ...POINTS,
    "Openings made",
    "Minutes each",
    "At list prices",
  ];
  return [
    `Model ${settings.model}, effort ${settings.effort}. Judges: ${JUDGES.join(", ")}.`,
    "",
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...VERSIONS.map(row),
    "",
    "A few runs can show a large difference and can't show a small one.",
  ].join("\n");
}

export function saveTable(s: Store, settings: Settings, runs: number): string {
  const text = table(s, settings, runs);
  save(join(s.out, "table.md"), `${text}\n`);
  return text;
}
