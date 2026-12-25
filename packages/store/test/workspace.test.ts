import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWorkspace } from "../src/index.ts";

const dbPath = () => join(mkdtempSync(join(tmpdir(), "mockingbird-workspace-")), "workspace.db");

/** A workspace with one project and one thread in it. */
function withThread(path = dbPath()) {
  const ws = openWorkspace(path);
  ws.addProject({ id: "p1", name: "Film", dir: "/films/film" });
  ws.addThread({
    id: "t1",
    projectId: "p1",
    name: "t1",
    dir: "/threads/t1",
    title: "Cut it",
    agent: "claude",
  });
  return ws;
}

const row = {
  day: "2026-12-07",
  threadId: "t1",
  projectId: "p1",
  agent: "claude",
  model: "sonnet",
  inputTokens: 100,
  outputTokens: 20,
  cachedTokens: 3000,
};

test("usage adds up in one row per day, thread, agent and model", () => {
  const ws = withThread();
  expect(ws.usage()).toEqual([]);
  ws.addUsage(row, {});
  ws.addUsage({ ...row, inputTokens: 5, outputTokens: 1, cachedTokens: 0 }, {});
  ws.addUsage({ ...row, model: "haiku" }, {});
  ws.addUsage({ ...row, day: "2026-12-08", agent: "scripted" }, {});
  ws.addUsage({ ...row, day: "2026-12-06" }, {});
  expect(ws.usage()).toEqual([
    { ...row, day: "2026-12-06" },
    { ...row, inputTokens: 105, outputTokens: 21 },
    { ...row, model: "haiku" },
    { ...row, day: "2026-12-08", agent: "scripted" },
  ]);
  ws.close();
});

test("a cost is kept only where one was reported, and added to", () => {
  const ws = withThread();
  ws.addUsage(row, {});
  expect(ws.usage()[0]?.costUsd).toBeUndefined();
  ws.addUsage({ ...row, costUsd: 0.25 }, {});
  ws.addUsage({ ...row, costUsd: 0.5 }, {});
  // More with no cost leaves the cost there was.
  ws.addUsage(row, {});
  expect(ws.usage()).toEqual([
    { ...row, inputTokens: 400, outputTokens: 80, cachedTokens: 12000, costUsd: 0.75 },
  ]);
  ws.close();
});

test("the totals the usage was worked out from are kept on the thread in the same step", () => {
  const ws = withThread();
  const totals = { sonnet: { inputTokens: 100, outputTokens: 20, cachedTokens: 3000 } };
  ws.addUsage(row, totals);
  expect(ws.thread("t1")?.usage).toEqual(totals);
  // A row that can't go in leaves the totals as they were, so nothing is lost or counted twice.
  expect(() =>
    ws.addUsage({ ...row, inputTokens: null as unknown as number }, { sonnet: "changed" }),
  ).toThrow();
  expect(ws.thread("t1")?.usage).toEqual(totals);
  expect(ws.usage()).toEqual([row]);
  ws.close();
});

test("a workspace.db from before the usage table gets it, with what its threads had used", () => {
  const path = dbPath();
  // The schema as it was at version 2 (#376), with threads that already reported totals.
  const old = new Database(path);
  old.run(`CREATE TABLE project (id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL, opened_at INTEGER NOT NULL, archived_at INTEGER)`);
  old.run(`CREATE TABLE thread (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL,
    dir TEXT NOT NULL, title TEXT NOT NULL, agent TEXT NOT NULL, model TEXT, effort TEXT, session TEXT,
    usage TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    archived_at INTEGER)`);
  old.run("CREATE INDEX thread_project ON thread (project_id)");
  old.run(`CREATE TABLE item (thread_id TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL,
    json TEXT NOT NULL, PRIMARY KEY (thread_id, id))`);
  old.run("INSERT INTO project VALUES ('p1', 'Film', '/films/film', 0, 0, NULL)");
  // Local time, so the day is the same whatever zone the test runs in.
  const moved = new Date(2026, 10, 30, 23, 30).getTime();
  const totals = {
    "claude-haiku-5-5": {
      inputTokens: 54658,
      outputTokens: 390,
      cachedTokens: 106245,
      costUsd: 0.012,
    },
    scripted: { inputTokens: 12, outputTokens: 8, cachedTokens: 0 },
  };
  const add = (id: string, usage: string, session: string | null) =>
    old.run(
      `INSERT INTO thread (id, project_id, name, dir, title, agent, session, usage, created_at, updated_at)
       VALUES (?1, 'p1', ?1, '/threads/' || ?1, 'A thread', 'claude', ?3, ?2, 0, ?4)`,
      [id, usage, session, moved],
    );
  add("t1", JSON.stringify(totals), "s1");
  add("t2", "{}", null);
  // Nothing mockingbird wrote, but nothing the upgrade should stop at or count either.
  add(
    "t4",
    JSON.stringify({ odd: "words", worse: { inputTokens: "many", outputTokens: -4 } }),
    null,
  );
  old.run("PRAGMA user_version = 2");
  old.close();

  const ws = openWorkspace(path);
  const base = { day: "2026-11-30", threadId: "t1", projectId: "p1", agent: "claude" };
  expect(ws.usage()).toEqual([
    {
      ...base,
      model: "claude-haiku-5-5",
      inputTokens: 54658,
      outputTokens: 390,
      cachedTokens: 106245,
      costUsd: 0.012,
    },
    { ...base, model: "scripted", inputTokens: 12, outputTokens: 8, cachedTokens: 0 },
  ]);
  // The thread still has its totals and its session, so what it uses next is measured from them.
  expect(ws.thread("t1")).toMatchObject({ usage: totals, session: "s1" });
  ws.close();
  // Opening it again runs nothing twice.
  const again = openWorkspace(path);
  expect(again.usage()).toHaveLength(2);
  again.close();
});

test("a thread whose saved totals can't be read doesn't stop the upgrade", () => {
  const path = dbPath();
  withThread(path).close();
  const old = new Database(path);
  old.run("DROP TABLE usage");
  old.run("DROP TABLE setting");
  old.run("DROP INDEX IF EXISTS thread_side");
  old.run("ALTER TABLE thread DROP COLUMN side");
  old.run("ALTER TABLE thread DROP COLUMN opened_at");
  old.run("UPDATE thread SET usage = 'not json'");
  old.run("PRAGMA user_version = 2");
  old.close();
  const ws = openWorkspace(path);
  expect(ws.usage()).toEqual([]);
  ws.close();
});

test("deleting a thread takes its row and its conversation, and leaves the rest (#410)", () => {
  const ws = withThread();
  ws.addThread({
    id: "t2",
    projectId: "p1",
    name: "t2",
    dir: "/threads/t2",
    title: "Other",
    agent: "claude",
  });
  ws.putItem("t1", { id: "a" });
  ws.putItem("t2", { id: "b" });
  ws.addUsage(row, {});
  ws.deleteThread("t1");
  expect(ws.thread("t1")).toBeUndefined();
  expect(ws.items("t1")).toEqual([]);
  expect(ws.threads().map((t) => t.id)).toEqual(["t2"]);
  expect(ws.items("t2")).toEqual([{ id: "b" }]);
  // What the agent used is still counted.
  expect(ws.usage()).toHaveLength(1);
  ws.close();
});

test("opening a conversation marks it the latest opened, and leaves when it moved alone (#410)", () => {
  const ws = withThread();
  expect(ws.thread("t1")?.openedAt).toBeUndefined();
  const moved = ws.thread("t1")?.updatedAt;
  ws.openThread("t1");
  const first = ws.thread("t1")?.openedAt ?? 0;
  expect(first).toBeGreaterThan(0);
  ws.openThread("t1");
  expect(ws.thread("t1")?.openedAt).toBeGreaterThan(first);
  expect(ws.thread("t1")?.updatedAt).toBe(moved);
  ws.close();
});

test("an older workspace.db gains settings and side chats (#536)", () => {
  const path = dbPath();
  withThread(path).close();
  const old = new Database(path);
  old.run("DROP INDEX IF EXISTS thread_side");
  old.run("ALTER TABLE thread DROP COLUMN side");
  old.run("DROP TABLE setting");
  old.run("PRAGMA user_version = 4");
  old.close();

  const ws = openWorkspace(path);
  expect(ws.thread("t1")?.side).toBeUndefined();
  expect(ws.setting("prefs")).toBeUndefined();
  ws.setSetting("prefs", '{"theme":"latte"}');
  ws.setSetting("prefs", '{"theme":"mocha"}');
  expect(ws.setting("prefs")).toBe('{"theme":"mocha"}');
  const side = { projectId: "p1", dir: "/threads/s", title: "Side", agent: "claude", side: true };
  expect(ws.addThread({ id: "s1", name: "s1", ...side }).side).toBe(true);
  ws.close();
});

const side = (id: string) => ({
  id,
  name: id,
  projectId: "p1",
  dir: `/threads/${id}`,
  title: "New thread",
  agent: "claude",
  side: true,
});

test("a project holds any number of side chats (#664)", () => {
  const ws = withThread();
  ws.addThread(side("s1"));
  ws.addThread(side("s2"));
  expect(
    ws
      .threads("p1")
      .filter((t) => t.side)
      .map((t) => t.id)
      .sort(),
  ).toEqual(["s1", "s2"]);
  ws.close();
});

test("a workspace.db that allowed one side chat keeps it and takes more (#664)", () => {
  const path = dbPath();
  const made = withThread(path);
  made.addThread(side("s1"));
  const asked = { id: "1/user", text: "Old question" };
  made.putItem("s1", asked);
  made.close();
  // As the schema was before #664: one side chat per project.
  const old = new Database(path);
  old.run("CREATE UNIQUE INDEX thread_side ON thread (project_id) WHERE side = 1");
  old.run("PRAGMA user_version = 5");
  expect(() =>
    old.run(
      "INSERT INTO thread (id, project_id, name, dir, title, agent, created_at, updated_at, side) VALUES ('x', 'p1', 'x', '/x', 'x', 'claude', 0, 0, 1)",
    ),
  ).toThrow();
  old.close();

  const ws = openWorkspace(path);
  ws.addThread(side("s2"));
  ws.addThread(side("s3"));
  const chats = ws.threads("p1").filter((t) => t.side);
  expect(chats.map((t) => t.id).sort()).toEqual(["s1", "s2", "s3"]);
  expect(ws.items("s1")).toEqual([asked]);
  ws.close();
  // Opened again, nothing runs twice and nothing is lost.
  const again = openWorkspace(path);
  expect(again.threads("p1").filter((t) => t.side)).toHaveLength(3);
  again.close();
});

test("what a conversation or a setting mentions is found as written, any case, never as a pattern (#588)", () => {
  const ws = withThread();
  ws.putItem("t1", {
    id: "1/user",
    files: ["/home/.mockingbird/uploads/ab12cd34ef56ab78/take.mp4"],
  });
  ws.setSetting("prefs", JSON.stringify({ last: "uploads/0011223344556677" }));
  expect(ws.mentions("ab12cd34ef56ab78")).toBe(true);
  expect(ws.mentions("AB12CD34EF56AB78")).toBe(true);
  expect(ws.mentions("0011223344556677")).toBe(true);
  expect(ws.mentions("ab12cd34ef56ab79")).toBe(false);
  // LIKE would match these; the text is never a pattern.
  expect(ws.mentions("ab12%")).toBe(false);
  expect(ws.mentions("ab12cd34ef56ab7_")).toBe(false);
  ws.close();
});

test("all that's said is read once, a batch at a time, with writes let in between (#892)", () => {
  const ws = withThread();
  const words = "w".repeat(300_000);
  for (let i = 0; i < 9; i++) ws.putItem("t1", { id: `${i}`, words });
  ws.setSetting("prefs", JSON.stringify({ last: "here" }));
  const batches: string[][] = [];
  for (const batch of ws.said()) {
    batches.push(batch);
    ws.putItem("t1", { id: "0", words: "changed meanwhile" });
  }
  expect(batches.length).toBeGreaterThan(2);
  for (const batch of batches) expect(batch.length).toBeLessThan(6);
  const all = batches.flat();
  expect(all.slice(0, 9).map((t) => JSON.parse(t).id)).toEqual([..."012345678"]);
  expect(all.slice(9)).toEqual([JSON.stringify({ last: "here" })]);
  ws.close();
  const none = openWorkspace(":memory:");
  expect([...none.said()]).toEqual([]);
  none.close();
});
