import type { AgentLimit, Used } from "@mockingbird/wire";

/** Every token a row counts: read, written and read again. */
export const total = (u: Used) => u.inputTokens + u.outputTokens + u.cachedTokens;

/** What several rows used together, with a cost only when one of them reported one. */
export function sum(rows: Used[]): Used {
  const add = (k: "inputTokens" | "outputTokens" | "cachedTokens") =>
    rows.reduce((n, r) => n + r[k], 0);
  return {
    inputTokens: add("inputTokens"),
    outputTokens: add("outputTokens"),
    cachedTokens: add("cachedTokens"),
    ...(rows.some((r) => r.costUsd !== undefined) && {
      costUsd: rows.reduce((n, r) => n + (r.costUsd ?? 0), 0),
    }),
  };
}

/** A count as a person reads it: "840", "12,400", "1.2 million". */
export function count(n: number): string {
  // A little under each step, so 999,960 reads as 1 million and not as 1000 thousand.
  for (const [from, size, word] of [
    [999.5e6, 1e9, "billion"],
    [999_950, 1e6, "million"],
  ] as const) {
    if (n < from) continue;
    const v = n / size;
    return `${v >= 99.95 ? Math.round(v).toLocaleString("en-US") : Number(v.toFixed(1))} ${word}`;
  }
  return Math.round(n).toLocaleString("en-US");
}

/** Whether any row has a cost to show. Without one, there's no cost column. */
export const hasCost = (rows: Used[]) => rows.some((u) => u.costUsd !== undefined);

export const tokens = (n: number) => `${count(n)} ${Math.round(n) === 1 ? "token" : "tokens"}`;

/** A cost in dollars: "$3.40". One too small to show as cents says so, and isn't shown as nothing. */
export const money = (usd: number) =>
  usd > 0 && usd < 0.005
    ? "less than $0.01"
    : usd.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** What a row's tokens were, in a sentence's worth: "1,200 read, 40 written, 9,000 read again". */
export const parts = (u: Used) =>
  `${count(u.inputTokens)} read, ${count(u.outputTokens)} written, ${count(u.cachedTokens)} read again`;

/** A YYYY-MM-DD day as a moment on this computer's calendar. */
const dateOf = (day: string) => {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** A day as a person says it: "Mon 7 Dec". */
export const dayName = (day: string) =>
  dateOf(day)
    .toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
    .replace(",", "");

/** The day of the month alone, for under the chart: "7". */
export const dayNumber = (day: string) => String(dateOf(day).getDate());

const WHEN = { hour: "numeric", minute: "2-digit" } as const;
/** A time today as "at 14:05", and on another day as "on Mon 7 Dec at 14:05". */
function moment(at: number, now: number): string {
  const d = new Date(at);
  const time = `at ${d.toLocaleTimeString("en-GB", WHEN)}`;
  if (d.toDateString() === new Date(now).toDateString()) return time;
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `on ${day.replace(",", "")} ${time}`;
}

/** What an agent said about the user's plan, as sentences: what, how much, until when, and when it said so. */
export function limitSentence(l: AgentLimit, agent: string, now = Date.now()): string {
  const said = {
    ok: `You're inside your ${l.window}.`,
    near: `You're close to your ${l.window}.`,
    reached: `Your ${l.window} is used up.`,
  }[l.state];
  return [
    said,
    l.used !== undefined && `${Math.round(l.used * 100)}% of it is used.`,
    l.resetsAt !== undefined && l.resetsAt > now && `It starts again ${moment(l.resetsAt, now)}.`,
    `${agent} said so ${moment(l.at, now)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
