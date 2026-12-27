import type { AgentEvent } from "@mockingbird/agents";
import {
  localDay,
  totalsOf,
  type UsageRow,
  type Used,
  type Workspace,
  type WorkspaceThread,
} from "@mockingbird/store";
import type { UsageReport } from "@mockingbird/wire";

/**
 * What the user's agents used (#394). An agent reports its session's totals,
 * so each report is turned into what was newly used since the last one and
 * added to that day's row. It's shown back to the user. Nothing here limits,
 * blocks or sends anything.
 */

type UsageEvent = Extract<AgentEvent, { type: "usage" }>;

/** How many days the chart shows, today included. */
export const DAYS = 14;

const COUNTS = ["inputTokens", "outputTokens", "cachedTokens"] as const;

/** The last `DAYS` days up to the one `ms` falls on, oldest first. */
export function lastDays(ms: number): string[] {
  const d = new Date(ms);
  // By the calendar, not by 24 hours, so a day the clocks change on isn't skipped or said twice.
  return Array.from({ length: DAYS }, (_, i) =>
    localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (DAYS - 1 - i)).getTime()),
  );
}

const carriedOn = (last: Used | undefined, now: Used): last is Used =>
  last !== undefined && COUNTS.every((k) => now[k] >= last[k]);

/**
 * What a session newly used, from its totals now and the ones before.
 *
 * Totals that are all at least what they were mean the session carried on,
 * so only the difference is new. Claude does that across a restart: a resumed
 * session counts on from the totals its own record of the conversation
 * saved (measured on 2.1.337, where the second turn's totals were the first's
 * plus its own). Any total that went down means the count started again from zero,
 * as it does when that record saved none, and then all of it is new.
 *
 * ponytail: a count that starts again and passes the old totals on every
 * number before it's next heard looks like it carried on, and only what's
 * above the old totals is counted. That counts too little, never twice. If
 * it shows, the driver has to say when its count starts again.
 */
export function newlyUsed(last: Used | undefined, now: Used): Used {
  const from = carriedOn(last, now) ? last : undefined;
  return {
    inputTokens: now.inputTokens - (from?.inputTokens ?? 0),
    outputTokens: now.outputTokens - (from?.outputTokens ?? 0),
    cachedTokens: now.cachedTokens - (from?.cachedTokens ?? 0),
    // A cost is an estimate the agent can revise down. It's never taken back off.
    ...(now.costUsd !== undefined && {
      costUsd: Math.max(0, now.costUsd - (from?.costUsd ?? 0)),
    }),
  };
}

/** Whether anything was used at all. */
const some = (u: Used) => COUNTS.some((k) => u[k] > 0) || (u.costUsd ?? 0) > 0;

/**
 * Takes an agent's report of its totals on one model: adds what's new to the
 * day `at` falls on, and keeps the totals on the thread for the next report.
 * `row` is the thread as it was when the turn started. Its agent and project
 * can't change while a turn runs.
 */
export function recordUsage(
  ws: Workspace,
  row: WorkspaceThread,
  e: UsageEvent,
  at = Date.now(),
): void {
  const model = typeof e.model === "string" ? e.model.trim().slice(0, 100) : "";
  const before = ws.thread(row.id)?.usage;
  if (!model || !before) return;
  const last = model in before ? totalsOf(before[model]) : undefined;
  const now = totalsOf(e);
  const used = newlyUsed(last, now);
  // While the count carries on, the next report is measured from the highest cost counted so
  // far. A report with no cost, or a lower one, would otherwise get the same money counted again.
  const kept =
    carriedOn(last, now) && last.costUsd !== undefined
      ? { ...now, costUsd: Math.max(last.costUsd, now.costUsd ?? 0) }
      : now;
  const totals = { ...before, [model]: kept };
  if (!some(used)) {
    ws.changeThread(row.id, { usage: totals });
    return;
  }
  ws.addUsage(
    {
      day: localDay(at),
      threadId: row.id,
      projectId: row.projectId,
      agent: row.agent,
      model,
      ...used,
    },
    totals,
  );
}

/** Rows added up. A cost is there only when at least one row had one. */
export function sum(rows: Used[]): Used {
  const out: Used = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  for (const r of rows) {
    for (const k of COUNTS) out[k] += r[k];
    if (r.costUsd !== undefined) out.costUsd = (out.costUsd ?? 0) + r.costUsd;
  }
  return out;
}

const all = (u: Used) => u.inputTokens + u.outputTokens + u.cachedTokens;
const most = <T extends Used>(list: T[]): T[] => list.sort((a, b) => all(b) - all(a));

function groups(rows: UsageRow[], key: (r: UsageRow) => string): UsageRow[][] {
  const by = new Map<string, UsageRow[]>();
  for (const r of rows) {
    const k = key(r);
    const g = by.get(k);
    if (g) g.push(r);
    else by.set(k, [r]);
  }
  return [...by.values()];
}

/**
 * What the page shows: each of the last `DAYS` days, then everything ever
 * recorded by model and by project and thread, the biggest first. `names`
 * gives what to call an agent, a project and a thread.
 */
export function report(
  rows: UsageRow[],
  names: {
    agent(id: string): string;
    project(id: string): string;
    thread(id: string): string;
  },
  at = Date.now(),
): UsageReport {
  const byDay = new Map(groups(rows, (r) => r.day).map((g) => [g[0]?.day, g]));
  return {
    days: lastDays(at).map((day) => ({ day, ...sum(byDay.get(day) ?? []) })),
    models: most(
      groups(rows, (r) => `${r.agent}\n${r.model}`).map((g) => ({
        agent: names.agent(g[0]?.agent ?? ""),
        model: g[0]?.model ?? "",
        ...sum(g),
      })),
    ),
    projects: most(
      groups(rows, (r) => r.projectId).map((g) => ({
        id: g[0]?.projectId ?? "",
        name: names.project(g[0]?.projectId ?? ""),
        ...sum(g),
        threads: most(
          groups(g, (r) => r.threadId).map((t) => ({
            id: t[0]?.threadId ?? "",
            title: names.thread(t[0]?.threadId ?? ""),
            ...sum(t),
          })),
        ),
      })),
    ),
  };
}
