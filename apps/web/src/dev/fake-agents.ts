import type { AgentInfo, AgentsReport, Used } from "@mockingbird/wire";

/**
 * The fake server's agents view: one agent that said something about the
 * plan, one that says nothing and one that isn't installed, and two weeks of
 * usage with days of nothing and one day far above the rest, so the chart is
 * tried on both. A browser test sets `window.freshFake` to see a workspace
 * where nothing has been used yet, and `window.noCostFake` for agents that report no cost.
 */

type Row = Used & { ago: number; project: string; thread: string; agent: string; model: string };
const row = (
  ago: number,
  where: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
  costUsd?: number,
): Row => {
  const [project = "", thread = ""] = where.split("/");
  const agent = model === "scripted" ? "Scripted agent" : "Claude";
  return {
    ago,
    project,
    thread,
    agent,
    model,
    inputTokens,
    outputTokens,
    cachedTokens,
    ...(costUsd !== undefined && { costUsd }),
  };
};

const SONNET = "claude-sonnet-5";
const HAIKU = "claude-haiku-5-5";
const ROWS: Row[] = [
  // Before the chart's fourteen days: in the tables, not in the chart.
  row(20, "p1/t3", SONNET, 310_000, 42_000, 6_100_000, 4.85),
  row(12, "p1/t3", SONNET, 120_000, 18_000, 2_200_000, 1.9),
  row(11, "p1/t3", SONNET, 45_000, 6_000, 800_000, 0.62),
  row(9, "p2/t4", HAIKU, 30_000, 4_000, 410_000, 0.09),
  // A long day of renders, far above every other.
  row(6, "p1/t2", SONNET, 2_400_000, 310_000, 58_000_000, 41.2),
  row(5, "p1/t2", HAIKU, 12_000, 900, 150_000, 0.03),
  // Next to nothing, and no cost reported.
  row(3, "p2/t4", "scripted", 12, 8, 0),
  row(1, "p1/t1", SONNET, 210_000, 31_000, 3_900_000, 3.1),
  row(0, "p1/t1", SONNET, 96_000, 14_000, 1_200_000, 1.25),
  row(0, "p1/t1", HAIKU, 8_000, 600, 90_000, 0.002),
];
const NAMES: Record<string, string> = {
  p1: "Lisbon interview",
  p2: "Podcast episode 12",
  t1: "Short for Instagram",
  t2: "Colour pass",
  t3: "First rough cut",
  t4: "Trim the intro",
};

/** The day `ago` days before today on this computer's calendar, as YYYY-MM-DD. */
function day(ago: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function sum(rows: Row[]): Used {
  const out: Used = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  for (const r of rows) {
    out.inputTokens += r.inputTokens;
    out.outputTokens += r.outputTokens;
    out.cachedTokens += r.cachedTokens;
    if (r.costUsd !== undefined) out.costUsd = (out.costUsd ?? 0) + r.costUsd;
  }
  return out;
}

const all = (u: Used) => u.inputTokens + u.outputTokens + u.cachedTokens;
/** The rows in groups by `key`, each as what `make` says of it, the most used first. */
const by = <T extends Used>(rows: Row[], key: keyof Row, make: (first: Row, group: Row[]) => T) =>
  [...new Set(rows.map((r) => r[key]))]
    .map((k) => rows.filter((r) => r[key] === k))
    .map((group) => make(group[0] as Row, group))
    .sort((a, b) => all(b) - all(a));

export function fakeAgents(agents: AgentInfo[]): AgentsReport {
  const now = Date.now();
  const rows =
    "freshFake" in globalThis
      ? []
      : "costOnlyFake" in globalThis
        ? ROWS.map((r) => ({ ...r, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }))
        : "noCostFake" in globalThis
          ? ROWS.map(({ costUsd: _, ...r }) => r)
          : ROWS;
  return structuredClone({
    agents: agents.map((a) => ({
      ...a,
      ...(a.id === "claude" && {
        version: "2.1.337",
        limit: {
          state: "near" as const,
          window: "5-hour limit",
          used: 0.86,
          resetsAt: now + 2 * 3_600_000,
          at: now - 25 * 60_000,
        },
      }),
      pointer:
        a.id === "claude"
          ? "Claude tells mockingbird about your plan's limits only when something about them changes. See them any time with /usage in Claude Code."
          : `${a.name} doesn't tell mockingbird about a plan or its limits.`,
    })),
    usage: {
      days: Array.from({ length: 14 }, (_, i) => ({
        day: day(13 - i),
        ...sum(rows.filter((r) => r.ago === 13 - i)),
      })),
      models: by(rows, "model", (r, g) => ({ agent: r.agent, model: r.model, ...sum(g) })),
      projects: by(rows, "project", (r, g) => ({
        id: r.project,
        name: NAMES[r.project] ?? r.project,
        ...sum(g),
        threads: by(g, "thread", (t, tg) => ({
          id: t.thread,
          title: NAMES[t.thread] ?? t.thread,
          ...sum(tg),
        })),
      })),
    },
  });
}
