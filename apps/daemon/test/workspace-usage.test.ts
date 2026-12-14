import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentEvent, scripted } from "@mockingbird/agents";
import { openWorkspace, type UsageRow, type Used, type Workspace } from "@mockingbird/store";
import type { AgentsReport } from "@mockingbird/wire";
import { agentsView, readVersion } from "../src/workspace/agents.ts";
import { lastDays, newlyUsed, recordUsage, report } from "../src/workspace/usage.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** What the agents used (#394): the arithmetic on a clock the test sets, then the server's route. */

const dirs: string[] = [];
const opened: Workspace[] = [];
afterEach(async () => {
  await cleanup();
  // Closed first: Windows won't remove a folder with an open database in it.
  for (const ws of opened.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Usage = Extract<AgentEvent, { type: "usage" }>;
const totals = (model: string, i: number, o: number, c: number, cost?: number): Usage => ({
  type: "usage",
  model,
  inputTokens: i,
  outputTokens: o,
  cachedTokens: c,
  ...(cost !== undefined && { costUsd: cost }),
});
const used = (i: number, o: number, c: number, cost?: number): Used => ({
  inputTokens: i,
  outputTokens: o,
  cachedTokens: c,
  ...(cost !== undefined && { costUsd: cost }),
});
/** A moment on this computer's own calendar, so a test means the same day in any time zone. */
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

/** A workspace with two projects and three threads, and what it says was used as of `now`. */
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "mb-usage-"));
  dirs.push(dir);
  const ws = openWorkspace(join(dir, "workspace.db"));
  opened.push(ws);
  const thread = (id: string, projectId: string, title: string, agent = "claude") =>
    ws.addThread({ id, projectId, name: id, dir: `/threads/${id}`, title, agent });
  ws.addProject({ id: "p1", name: "Film", dir: "/films/film" });
  ws.addProject({ id: "p2", name: "Podcast", dir: "/films/podcast" });
  const threads = {
    cut: thread("t1", "p1", "Cut it"),
    grade: thread("t2", "p1", "Grade it"),
    intro: thread("t3", "p2", "Trim the intro", "scripted"),
  };
  const names = {
    agent: (id: string) => ({ claude: "Claude", scripted: "Scripted agent" })[id] ?? id,
    project: (id: string) => ws.project(id)?.name ?? "?",
    thread: (id: string) => ws.thread(id)?.title ?? "?",
  };
  const seen = (now: number) => report(ws.usage(), names, now);
  /** The days that had anything, as `day: tokens read, written, read again`. */
  const days = (now: number) =>
    seen(now)
      .days.filter((d) => d.inputTokens + d.outputTokens + d.cachedTokens > 0)
      .map((d) => `${d.day}: ${d.inputTokens} ${d.outputTokens} ${d.cachedTokens}`);
  return { ws, ...threads, seen, days };
}

test("totals become what was newly used, and are never counted twice or below zero", () => {
  // The first report is all new.
  expect(newlyUsed(undefined, used(100, 20, 3000, 0.5))).toEqual(used(100, 20, 3000, 0.5));
  // Totals that went up carried on: only the difference is new.
  expect(newlyUsed(used(100, 20, 3000, 0.5), used(150, 25, 7000, 0.75))).toEqual(
    used(50, 5, 4000, 0.25),
  );
  // The same totals again are nothing new.
  expect(newlyUsed(used(100, 20, 3000), used(100, 20, 3000))).toEqual(used(0, 0, 0));
  // One total that went down means the count started again, so all of it is new.
  expect(newlyUsed(used(100, 20, 3000, 0.5), used(120, 4, 3500, 0.1))).toEqual(
    used(120, 4, 3500, 0.1),
  );
  // A cost that was revised down takes nothing back, and one that appears is counted from there.
  expect(newlyUsed(used(100, 20, 3000, 0.5), used(110, 21, 3000, 0.4)).costUsd).toBe(0);
  expect(newlyUsed(used(100, 20, 3000), used(110, 21, 3000, 0.4)).costUsd).toBe(0.4);
  expect(newlyUsed(used(100, 20, 3000, 0.5), used(110, 21, 3000)).costUsd).toBeUndefined();
});

test("a session that's resumed and counts on adds only what's new", () => {
  const { ws, cut, days, seen } = workspace();
  // Claude's totals over three turns of one session, each turn in a new process (#394).
  recordUsage(ws, cut, totals("haiku", 54_538, 378, 52_958, 0.0115), at(7));
  recordUsage(ws, cut, totals("haiku", 54_658, 390, 106_245, 0.0121), at(7));
  recordUsage(ws, cut, totals("haiku", 54_800, 500, 160_000, 0.02), at(7));
  expect(days(at(7))).toEqual(["2026-12-07: 54800 500 160000"]);
  expect(seen(at(7)).days.at(-1)?.costUsd).toBeCloseTo(0.02, 10);
  // The thread keeps the totals it last heard, to measure the next ones from.
  expect(ws.thread("t1")?.usage).toEqual({ haiku: used(54_800, 500, 160_000, 0.02) });
  // The same report twice, as after a turn that used nothing, adds nothing.
  recordUsage(ws, cut, totals("haiku", 54_800, 500, 160_000, 0.02), at(7));
  expect(days(at(7))).toEqual(["2026-12-07: 54800 500 160000"]);
});

test("a cost left out of a report, or revised down, isn't counted again later", () => {
  const { ws, cut, grade, seen } = workspace();
  recordUsage(ws, cut, totals("haiku", 100, 10, 1000, 0.5), at(7));
  recordUsage(ws, cut, totals("haiku", 200, 20, 2000), at(7));
  recordUsage(ws, cut, totals("haiku", 300, 30, 3000, 0.7), at(7));
  recordUsage(ws, grade, totals("haiku", 100, 10, 1000, 0.5), at(7));
  recordUsage(ws, grade, totals("haiku", 200, 20, 2000, 0.4), at(7));
  recordUsage(ws, grade, totals("haiku", 300, 30, 3000, 0.5), at(7));
  const [first, second] = seen(at(7)).projects[0]?.threads ?? [];
  expect(first?.costUsd).toBeCloseTo(0.7, 10);
  expect(second?.costUsd).toBeCloseTo(0.5, 10);
  // A count that starts again starts its cost again too.
  recordUsage(ws, grade, totals("haiku", 50, 5, 500, 0.1), at(7));
  expect(seen(at(7)).projects[0]?.threads.find((t) => t.id === "t2")?.costUsd).toBeCloseTo(0.6, 10);
});

test("a session that starts again from zero is added whole", () => {
  const { ws, cut, days } = workspace();
  recordUsage(ws, cut, totals("haiku", 1000, 400, 9000), at(7));
  // Lower than before: the count began again, and none of this was counted yet.
  recordUsage(ws, cut, totals("haiku", 300, 50, 2000), at(7));
  expect(days(at(7))).toEqual(["2026-12-07: 1300 450 11000"]);
  // And it carries on from there.
  recordUsage(ws, cut, totals("haiku", 500, 60, 2500), at(7));
  expect(days(at(7))).toEqual(["2026-12-07: 1500 460 11500"]);
});

test("a new session's totals aren't measured from the old one's", () => {
  const { ws, cut, days } = workspace();
  recordUsage(ws, cut, totals("haiku", 1000, 400, 9000), at(7));
  // What a turn does when the agent gives a session it didn't have before.
  ws.changeThread("t1", { session: "another", usage: {} });
  // Higher on every count, which alone would look like the old session carrying on.
  recordUsage(ws, cut, totals("haiku", 2000, 500, 9500), at(7));
  expect(days(at(7))).toEqual(["2026-12-07: 3000 900 18500"]);
});

test("two models in one thread are counted apart", () => {
  const { ws, cut, seen } = workspace();
  recordUsage(ws, cut, totals("opus", 100, 10, 1000, 1), at(7));
  recordUsage(ws, cut, totals("haiku", 5000, 50, 0, 0.01), at(7));
  recordUsage(ws, cut, totals("opus", 300, 30, 4000, 3), at(7));
  recordUsage(ws, cut, totals("haiku", 5000, 50, 0, 0.01), at(7));
  expect(seen(at(7)).models).toEqual([
    { agent: "Claude", model: "haiku", ...used(5000, 50, 0, 0.01) },
    { agent: "Claude", model: "opus", ...used(300, 30, 4000, 3) },
  ]);
});

test("usage lands on the day it happened, across midnight, for the last 14 days", () => {
  const { ws, cut, days, seen } = workspace();
  recordUsage(ws, cut, totals("haiku", 100, 10, 1000), at(7, 23, 59));
  // The same session a minute into the next day: only what's new goes on the new day.
  recordUsage(ws, cut, totals("haiku", 180, 15, 2500), at(8, 0, 1));
  expect(days(at(8, 0, 2))).toEqual(["2026-12-07: 100 10 1000", "2026-12-08: 80 5 1500"]);

  const two = seen(at(8, 0, 2)).days;
  expect(two.map((d) => d.day)).toEqual(lastDays(at(8)));
  expect(two).toHaveLength(14);
  expect([two[0]?.day, two.at(-1)?.day]).toEqual(["2026-11-25", "2026-12-08"]);
  // A day nothing was used on is there, with nothing.
  expect(two[0]).toEqual({ day: "2026-11-25", ...used(0, 0, 0) });
  // Fourteen days on, the chart has moved past both. They're still in what's recorded.
  expect(days(at(22))).toEqual([]);
  expect(seen(at(22)).models).toEqual([
    { agent: "Claude", model: "haiku", ...used(180, 15, 2500) },
  ]);
});

test("by project and thread, the most used first, with a cost only where one was reported", () => {
  const { ws, cut, grade, intro, seen } = workspace();
  recordUsage(ws, cut, totals("haiku", 100, 10, 1000, 0.25), at(6));
  recordUsage(ws, grade, totals("haiku", 900, 90, 9000, 0.5), at(7));
  recordUsage(ws, intro, totals("scripted", 12, 8, 0), at(7));
  ws.changeThread("t2", { title: "Grade it warmer" });
  const { projects, models } = seen(at(7));
  expect(projects).toEqual([
    {
      id: "p1",
      name: "Film",
      ...used(1000, 100, 10_000, 0.75),
      threads: [
        { id: "t2", title: "Grade it warmer", ...used(900, 90, 9000, 0.5) },
        { id: "t1", title: "Cut it", ...used(100, 10, 1000, 0.25) },
      ],
    },
    {
      id: "p2",
      name: "Podcast",
      ...used(12, 8, 0),
      threads: [{ id: "t3", title: "Trim the intro", ...used(12, 8, 0) }],
    },
  ]);
  expect(models.map((m) => `${m.agent} ${m.model} ${m.costUsd}`)).toEqual([
    "Claude haiku 0.75",
    "Scripted agent scripted undefined",
  ]);
});

test("the report on many rows is what the plain filter-and-group version gives", () => {
  const now = at(7);
  const day = lastDays(now);
  const rows: UsageRow[] = Array.from({ length: 3000 }, (_, i) => ({
    // Some days are outside the chart's fourteen.
    day: i % 9 === 0 ? "2020-01-01" : (day[i % 14] ?? ""),
    threadId: `t${i % 40}`,
    projectId: `p${i % 6}`,
    agent: `a${i % 3}`,
    model: `m${i % 5}`,
    inputTokens: (i * 7) % 100,
    outputTokens: (i * 13) % 50,
    cachedTokens: (i * 3) % 9,
    ...(i % 4 ? { costUsd: (i % 50) / 100 } : {}),
  }));
  const names = {
    agent: (i: string) => `n-${i}`,
    project: (i: string) => `n-${i}`,
    thread: (i: string) => `n-${i}`,
  };
  // The way it was before: a copy per row, a filter per day.
  const by = (list: UsageRow[], key: (r: UsageRow) => string) => {
    const m = new Map<string, UsageRow[]>();
    for (const r of list) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return [...m.values()];
  };
  const big = <T extends Used>(l: T[]) =>
    l.sort(
      (a, b) =>
        b.inputTokens +
        b.outputTokens +
        b.cachedTokens -
        (a.inputTokens + a.outputTokens + a.cachedTokens),
    );
  const total = (g: UsageRow[]) => {
    const o: Used = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    for (const r of g) {
      o.inputTokens += r.inputTokens;
      o.outputTokens += r.outputTokens;
      o.cachedTokens += r.cachedTokens;
      if (r.costUsd !== undefined) o.costUsd = (o.costUsd ?? 0) + r.costUsd;
    }
    return o;
  };
  const want = {
    days: day.map((d) => ({ day: d, ...total(rows.filter((r) => r.day === d)) })),
    models: big(
      by(rows, (r) => `${r.agent}\n${r.model}`).map((g) => ({
        agent: names.agent(g[0]?.agent ?? ""),
        model: g[0]?.model ?? "",
        ...total(g),
      })),
    ),
    projects: big(
      by(rows, (r) => r.projectId).map((g) => ({
        id: g[0]?.projectId ?? "",
        name: names.project(g[0]?.projectId ?? ""),
        ...total(g),
        threads: big(
          by(g, (r) => r.threadId).map((t) => ({
            id: t[0]?.threadId ?? "",
            title: names.thread(t[0]?.threadId ?? ""),
            ...total(t),
          })),
        ),
      })),
    ),
  };
  expect(report(rows, names, now)).toEqual(want);
});

test("what an agent reports is checked before it's counted", () => {
  const { ws, cut, days } = workspace();
  const odd = (e: object) => recordUsage(ws, cut, e as Usage, at(7));
  odd({ type: "usage", model: "", inputTokens: 5, outputTokens: 5, cachedTokens: 5 });
  odd({ type: "usage", model: 7, inputTokens: 5, outputTokens: 5, cachedTokens: 5 });
  expect(days(at(7))).toEqual([]);
  odd({
    type: "usage",
    model: "haiku",
    inputTokens: Number.NaN,
    outputTokens: -40,
    cachedTokens: "lots",
    costUsd: -1,
  });
  expect(ws.usage()).toEqual([]);
  odd({
    type: "usage",
    model: "haiku",
    inputTokens: 10.4,
    outputTokens: Infinity,
    cachedTokens: 3,
  });
  expect(days(at(7))).toEqual(["2026-12-07: 10 0 3"]);
  expect(ws.usage()[0]?.costUsd).toBeUndefined();
});

test("an agent's version is read from its own program, and a slow or missing one is no error", async () => {
  // Bun itself stands in for an agent's program: it answers --version the same way.
  expect(await readVersion(process.execPath)).toBe(Bun.version);
  expect(await readVersion(join(tmpdir(), "no-such-agent"))).toBeUndefined();
  const before = Date.now();
  expect(
    await readVersion(process.execPath, 300, ["-e", "await Bun.sleep(20000)"]),
  ).toBeUndefined();
  expect(Date.now() - before).toBeLessThan(5000);
});

test("what an agent says about the plan is kept as said, and nonsense is dropped", async () => {
  const { ws } = workspace();
  const about = agentsView(ws, [scripted()]);
  const limit = async () => (await about.report()).agents[0]?.limit;
  expect(await limit()).toBeUndefined();
  about.heard(
    "scripted",
    { type: "limit", state: "near", window: "five_hour", used: 0.86, resetsAt: 2e12 },
    1000,
  );
  expect(await limit()).toEqual({
    state: "near",
    window: "5-hour limit",
    used: 0.86,
    resetsAt: 2e12,
    at: 1000,
  });
  // A window it doesn't know is called a plan limit. A share that isn't one is left out.
  about.heard(
    "scripted",
    { type: "limit", state: "reached", window: "x".repeat(500), used: 86 },
    2000,
  );
  expect(await limit()).toEqual({ state: "reached", window: "plan limit", at: 2000 });
  about.heard("scripted", { type: "limit", state: "fine" as "ok" }, 3000);
  expect((await limit())?.at).toBe(2000);
});

test("the server records what a scripted agent reports and the agents route gives it back", async () => {
  // Totals that grow each turn, as a real session's do, on two models, and a word about the plan.
  const agent = scripted((_turn, n) => [
    { type: "text", id: "t", delta: "Done." },
    { type: "limit", state: "near", window: "seven_day", used: 0.9, resetsAt: 2e12 },
    totals("big", 1000 * (n + 1), 100 * (n + 1), 50_000 * (n + 1), 0.5 * (n + 1)),
    totals("small", 10, 1, 0),
  ]);
  const s = await setup({ agents: [agent] });
  const get = (headers: Record<string, string> = { authorization: `Bearer ${s.r.token}` }) =>
    fetch(`${s.base}/api/agents`, { headers });
  const read = async () => (await (await get()).json()) as AgentsReport;

  // Like every route, it wants the token.
  expect((await get({})).status).toBe(403);
  const empty = await read();
  expect(empty.usage).toMatchObject({ models: [], projects: [] });
  expect(empty.usage.days).toHaveLength(14);
  expect(empty.usage.days.every((d) => d.inputTokens + d.outputTokens + d.cachedTokens === 0)).toBe(
    true,
  );
  expect(empty.agents).toEqual([
    {
      id: "scripted",
      name: "Scripted agent",
      models: [],
      efforts: [],
      ready: true,
      pointer: "Scripted agent doesn't tell mockingbird about a plan or its limits.",
    },
  ]);

  const ended = () => s.got.filter((m) => m.type === "item" && m.item.kind === "end").length;
  const before = Date.now();
  for (const [n, text] of ["cut the pauses", "and the intro"].entries()) {
    expect((await s.call(`/api/threads/${s.thread}/send`, { text })).status).toBe(200);
    await until(() => ended() === n + 1);
  }
  const { agents, usage } = await read();
  const today = usage.days.at(-1);
  // Two turns: the second one's totals are the session's, so they're the whole of it.
  expect(today).toMatchObject(used(2010, 201, 100_000, 1));
  expect(usage.days.slice(0, -1).every((d) => d.inputTokens === 0)).toBe(true);
  expect(usage.models).toEqual([
    { agent: "Scripted agent", model: "big", ...used(2000, 200, 100_000, 1) },
    { agent: "Scripted agent", model: "small", ...used(10, 1, 0) },
  ]);
  expect(usage.projects).toEqual([
    {
      id: expect.any(String),
      name: "Film",
      ...used(2010, 201, 100_000, 1),
      threads: [{ id: s.thread, title: "cut the pauses", ...used(2010, 201, 100_000, 1) }],
    },
  ]);
  expect(agents[0]?.limit).toEqual({
    state: "near",
    window: "weekly limit",
    used: 0.9,
    resetsAt: 2e12,
    at: expect.any(Number),
  });
  expect(agents[0]?.limit?.at).toBeGreaterThanOrEqual(before);
});

test("the agents mockingbird knows each say where to look, whether installed or not", async () => {
  const s = await setup({
    agents: ["claude", "gemini", "opencode"].map((id) => ({ ...scripted(), id, name: id })),
  });
  const res = await fetch(`${s.base}/api/agents`, {
    headers: { authorization: `Bearer ${s.r.token}` },
  });
  expect(res.status).toBe(200);
  const { agents } = (await res.json()) as AgentsReport;
  expect(agents.map((a) => a.id)).toEqual(["claude", "gemini", "opencode"]);
  for (const a of agents) {
    // Installed or not depends on the computer the test runs on. Either way it's said in full.
    if (a.ready) expect(a.why).toBeUndefined();
    else expect(a.why).toMatch(/isn't installed on this computer\.$/);
    if (!a.ready) expect(a.version).toBeUndefined();
    if (a.version !== undefined) expect(a.version).toMatch(/^\d+\.\d+/);
    expect(a.pointer).toMatch(/mockingbird/);
  }
  expect(agents[0]?.pointer).toContain("/usage in Claude Code");
  expect(agents[1]?.pointer).toContain("/stats in Gemini CLI");
  expect(agents[2]?.pointer).toContain("opencode stats");
});
