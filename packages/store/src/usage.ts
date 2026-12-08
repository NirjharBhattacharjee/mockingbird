import type { Database } from "bun:sqlite";

/**
 * What the user's agents used, by day (#394), in `workspace.db`. One row per
 * day, thread, agent and model, added to as the agent reports more. It's
 * shown back to the user and never used to limit anything.
 */

/** The computer's own day a moment falls on, as YYYY-MM-DD. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** A count that can be trusted: a whole number, never below zero. Anything else counts as nothing. */
const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;

/** An agent's totals with only what can be trusted in them. */
export function totalsOf(v: unknown): Used {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const cost = o.costUsd;
  return {
    inputTokens: count(o.inputTokens),
    outputTokens: count(o.outputTokens),
    cachedTokens: count(o.cachedTokens),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 && { costUsd: cost }),
  };
}

const INSERT = "INSERT INTO usage VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)";
const values = (r: UsageRow) => [
  r.day,
  r.threadId,
  r.projectId,
  r.agent,
  r.model,
  r.inputTokens,
  r.outputTokens,
  r.cachedTokens,
  r.costUsd ?? null,
];

/**
 * The table, and what threads from before it had already used. A thread kept
 * only its latest totals then, so all of them go on the day the thread last
 * moved, under the agent it has now. The day is worked out here and not by
 * SQLite, so it's the same day `localDay` gives everywhere else.
 */
export function usageMigration(db: Database): void {
  db.run(`CREATE TABLE usage (
    day            TEXT NOT NULL,
    thread_id      TEXT NOT NULL,
    project_id     TEXT NOT NULL,
    agent          TEXT NOT NULL,
    model          TEXT NOT NULL,
    input_tokens   INTEGER NOT NULL DEFAULT 0,
    output_tokens  INTEGER NOT NULL DEFAULT 0,
    cached_tokens  INTEGER NOT NULL DEFAULT 0,
    cost_usd       REAL,
    PRIMARY KEY (day, thread_id, agent, model)
  )`);
  type Old = { id: string; project_id: string; agent: string; usage: string; updated_at: number };
  const threads = db
    .query<Old, []>("SELECT id, project_id, agent, usage, updated_at FROM thread")
    .all();
  for (const t of threads) {
    let totals: unknown;
    try {
      totals = JSON.parse(t.usage);
    } catch {
      continue; // nothing mockingbird wrote, and nothing to stop an upgrade for
    }
    for (const [model, used] of Object.entries(totals ?? {})) {
      const u = totalsOf(used);
      if (!u.inputTokens && !u.outputTokens && !u.cachedTokens && !u.costUsd) continue;
      db.run(
        INSERT,
        values({
          day: localDay(t.updated_at),
          threadId: t.id,
          projectId: t.project_id,
          agent: t.agent,
          model,
          ...u,
        }),
      );
    }
  }
}

/** Tokens read, written and read again from the agent's cache, and what they cost when the agent says. */
export type Used = {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd?: number;
};

export type UsageRow = Used & {
  /** The computer's own day it was used on, as YYYY-MM-DD. */
  day: string;
  threadId: string;
  projectId: string;
  agent: string;
  model: string;
};

export type UsageStore = {
  /**
   * Adds what a thread newly used to its row for that day, and keeps the
   * session's totals it was worked out from on the thread, in one step, so a
   * crash between the two can't count the same tokens twice.
   */
  addUsage(row: UsageRow, totals: Record<string, unknown>): void;
  /** Every row, oldest day first. */
  usage(): UsageRow[];
};

type Row = {
  day: string;
  thread_id: string;
  project_id: string;
  agent: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost_usd: number | null;
};

export function usageStore(db: Database): UsageStore {
  const add = db.transaction((r: UsageRow, totals: Record<string, unknown>) => {
    // A cost added to none is that cost. Adding none leaves the cost there was.
    db.run(
      `${INSERT}
       ON CONFLICT (day, thread_id, agent, model) DO UPDATE SET
         input_tokens = input_tokens + excluded.input_tokens,
         output_tokens = output_tokens + excluded.output_tokens,
         cached_tokens = cached_tokens + excluded.cached_tokens,
         cost_usd = CASE WHEN excluded.cost_usd IS NULL THEN cost_usd
                         ELSE COALESCE(cost_usd, 0) + excluded.cost_usd END`,
      values(r),
    );
    db.run("UPDATE thread SET usage = ?2 WHERE id = ?1", [r.threadId, JSON.stringify(totals)]);
  });
  return {
    addUsage: (row, totals) => void add.immediate(row, totals),
    // ponytail: every row is read and added up by the caller. Add them up in SQL, or
    // keep fewer days, if a workspace ever has enough of them to show.
    usage: () =>
      db
        .query<Row, []>("SELECT * FROM usage ORDER BY day, rowid")
        .all()
        .map((r) => ({
          day: r.day,
          threadId: r.thread_id,
          projectId: r.project_id,
          agent: r.agent,
          model: r.model,
          inputTokens: r.input_tokens,
          outputTokens: r.output_tokens,
          cachedTokens: r.cached_tokens,
          ...(r.cost_usd !== null && { costUsd: r.cost_usd }),
        })),
  };
}
