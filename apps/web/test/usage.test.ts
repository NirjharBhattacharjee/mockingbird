import { expect, test } from "bun:test";
import { fake } from "../src/dev/fake.ts";
import {
  count,
  dayName,
  dayNumber,
  hasCost,
  limitSentence,
  money,
  parts,
  tokens,
  total,
} from "../src/lib/usage.ts";

test("a count reads as a person would say it", () => {
  expect(count(0)).toBe("0");
  expect(count(840)).toBe("840");
  expect(count(12_400)).toBe("12,400");
  expect(count(999_949)).toBe("999,949");
  expect(count(999_960)).toBe("1 million");
  expect(count(1_200_000)).toBe("1.2 million");
  expect(count(1_557_990)).toBe("1.6 million");
  expect(count(99_960_000)).toBe("100 million");
  expect(count(120_400_000)).toBe("120 million");
  expect(count(999_600_000)).toBe("1 billion");
  expect(count(3.25e9)).toBe("3.3 billion");
  expect(tokens(1)).toBe("1 token");
  expect(tokens(1_200_000)).toBe("1.2 million tokens");
});

test("a cost is in dollars and cents, and a tiny one isn't shown as nothing", () => {
  expect(money(3.4)).toBe("$3.40");
  expect(money(0)).toBe("$0.00");
  expect(money(0.0036)).toBe("less than $0.01");
  expect(money(0.006)).toBe("$0.01");
  expect(money(1234.5)).toBe("$1,234.50");
});

test("a row's tokens add up, and say what they were", () => {
  const u = { inputTokens: 1200, outputTokens: 40, cachedTokens: 1_500_000 };
  expect(total(u)).toBe(1_501_240);
  expect(parts(u)).toBe("1,200 read, 40 written, 1.5 million read again");
});

test("a day is named on this computer's calendar", () => {
  expect(dayName("2026-12-07")).toBe("Mon 7 Dec");
  expect(dayName("2026-11-25")).toBe("Wed 25 Nov");
  expect(dayNumber("2026-12-07")).toBe("7");
});

test("what an agent said about the plan reads as sentences", () => {
  const now = new Date(2026, 11, 7, 15, 0).getTime();
  const at = new Date(2026, 11, 7, 14, 5).getTime();
  const resetsAt = new Date(2026, 11, 7, 18, 0).getTime();
  expect(
    limitSentence(
      { state: "near", window: "5-hour limit", used: 0.857, resetsAt, at },
      "Claude",
      now,
    ),
  ).toBe(
    "You're close to your 5-hour limit. 86% of it is used. It starts again at 18:00. Claude said so at 14:05.",
  );
  // A reset on another day names the day. One that has passed isn't said.
  const later = new Date(2026, 11, 9, 9, 30).getTime();
  expect(
    limitSentence({ state: "reached", window: "weekly limit", resetsAt: later, at }, "Claude", now),
  ).toBe(
    "Your weekly limit is used up. It starts again on Wed 9 Dec at 9:30. Claude said so at 14:05.",
  );
  expect(
    limitSentence({ state: "ok", window: "plan limit", resetsAt: at, at }, "Claude", now),
  ).toBe("You're inside your plan limit. Claude said so at 14:05.");
});

test("the fake's agents and usage are what the page's test looks for", async () => {
  const { agents, usage } = await fake().agents();
  expect(agents.map((a) => `${a.name}: ${a.ready ? (a.version ?? "ready") : a.why}`)).toEqual([
    "Claude: 2.1.337",
    "Scripted agent: ready",
    "Codex: Codex isn't installed on this computer.",
  ]);
  expect(usage.days).toHaveLength(14);
  // One day far above the rest, and days with nothing, so the chart is tried on both.
  const all = usage.days.map(total);
  expect(Math.max(...all)).toBeGreaterThan(
    20 * (all.filter((n) => n > 0).sort((a, b) => a - b)[1] ?? 0),
  );
  expect(all.filter((n) => n === 0).length).toBeGreaterThan(2);
  // The same tokens whichever way they're cut.
  const sum = (rows: { inputTokens: number; outputTokens: number; cachedTokens: number }[]) =>
    rows.reduce((n, r) => n + total(r), 0);
  expect(sum(usage.models)).toBe(sum(usage.projects));
  expect(sum(usage.projects)).toBe(sum(usage.projects.flatMap((p) => p.threads)));
  expect(sum(usage.models)).toBeGreaterThanOrEqual(sum(usage.days));
});

test("the cost column is there only when some row has a cost", () => {
  const used = { inputTokens: 1, outputTokens: 1, cachedTokens: 0 };
  expect(hasCost([])).toBe(false);
  expect(hasCost([used, { ...used }])).toBe(false);
  expect(hasCost([used, { ...used, costUsd: 0 }])).toBe(true);
});
