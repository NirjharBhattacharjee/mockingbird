import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Script, scripted } from "@mockingbird/agents";
import type { Answer, Item } from "@mockingbird/wire";
import { workspaceDb } from "../src/workspace/projects.ts";
import { runs } from "../src/workspace/runs.ts";

/** What is saved about a question Stop ended, and one the user said no to (#1056). */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A thread held on one question, on an agent that keeps what it's told. */
async function asked(tool: string) {
  const home = mkdtempSync(join(tmpdir(), "mb-unanswered-"));
  dirs.push(home);
  const got: Answer[][] = [];
  const script: Script = function* (_turn, _n, answers) {
    got.push(answers);
    yield { type: "question", id: "q1", title: "Use this look?", tool, input: {} };
  };
  const ws = workspaceDb(home);
  ws.addThread({
    id: "t",
    projectId: "p",
    name: "t",
    dir: home,
    title: "x",
    agent: "scripted",
  });
  const r = runs({
    ws,
    agents: [scripted(script)],
    servers: {},
    publish: () => {},
    changed: () => {},
    tell: () => {},
    heard: () => {},
  });
  const row = ws.thread("t");
  if (!row) throw new Error("no thread");
  r.send(row, { text: "go" });
  while (!r.waiting("t")) await Bun.sleep(5);
  const over = async () => {
    while (r.running("t")) await Bun.sleep(5);
    const question = (ws.items("t") as Item[]).find((i) => i.kind === "question");
    ws.close();
    return { question, got };
  };
  return { r, row, over };
}

test.each(["", "Bash"])("Stop saves that nobody answered (tool %p)", async (tool) => {
  const { r, over } = await asked(tool);
  r.stop("t");
  const { question, got } = await over();
  expect(question).toMatchObject({ unanswered: true, answer: { allow: false } });
  // The agent hears what it always has.
  expect(got).toEqual([[{ allow: false }]]);
});

test("the user's own No is saved as their answer", async () => {
  const { r, row, over } = await asked("");
  r.answer(row, "1:q1", { allow: false });
  const { question } = await over();
  expect(question).toMatchObject({ answer: { allow: false } });
  expect(question).not.toHaveProperty("unanswered");
});
