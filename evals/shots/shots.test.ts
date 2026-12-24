import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe as agentInfo } from "../../apps/daemon/src/workspace/agents.ts";
import { claude } from "../../packages/agents/src/index.ts";
import { NEST, NESTED } from "./box.ts";
import { drewWith, pinned } from "./draw.ts";
import { clipIn, isIn } from "./index.ts";
import { claudeJudge, parse, shuffled } from "./judge.ts";
import { pick } from "./pictures.ts";
import { agreed, price, todo } from "./run.ts";
import { promptFor, SHOTS } from "./shots.ts";
import { type Drawn, save, store } from "./store.ts";
import { report, sheet } from "./table.ts";

/** What `eval:shots` counts and prints; `run.test.ts` runs it (#1025). */
const dir = mkdtempSync(join(tmpdir(), "mb-shots-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const drawn: Drawn = {
  ...{ clip: true, minutes: 12, permissions: 3, questions: 1, drewWith: ["Swift", "Metal"] },
  costUsd: 1.5,
  models: ["claude-opus-5-6"],
};

test("only the third row's user writes the five points", () => {
  expect(promptFor("after", "s23")).toBe(
    "Make a 3-second 3D shot: A bee lands on a sunflower and walks across its centre.",
  );
  expect(promptFor("before", "s23")).toBe(promptFor("after", "s23"));
  expect(promptFor("after-bar", "s23")).toContain("5. whether a demanding director would");
});

test("a clip like the test's gives the test's frames", () => {
  expect(pick({ count: 72, fps: 24 })).toEqual({
    ...{ across: [0, 10, 20, 30, 41, 51, 61, 71], inARow: [34, 35, 36, 37], full: 45 },
  });
  // Twice the frames a second: the four are still a 24th of a second apart.
  expect(pick({ count: 180, fps: 60 }).inARow).toEqual([84, 87, 90, 93]);
  expect(pick({ count: 1, fps: 24 })).toEqual({
    ...{ across: Array(8).fill(0), inARow: [0, 0, 0, 0], full: 0 },
  });
});

test("the letters are shuffled by the shot and the judge, the same each time", () => {
  const rows = ["test", "before", "after", "after-bar"];
  expect(shuffled(rows, "s04/0")).toEqual(shuffled(rows, "s04/0"));
  const firsts = Object.keys(SHOTS).flatMap((s) =>
    [0, 1, 2].map((n) => shuffled(rows, `${s}/${n}`)[0]),
  );
  expect(new Set(firsts).size).toBe(4);
});

test("a judge's answer needs every letter once and five scores from 1 to 10", () => {
  const good = { scores: { A: [1, 2, 3, 4, 5], B: [9, 9, 9, 9, 10] }, rank: ["B", "A"], why: {} };
  const said = (o: object) =>
    `Here it is:\n\`\`\`json\n${JSON.stringify({ ...good, ...o })}\n\`\`\``;
  expect(parse(said({}), ["A", "B"])).toEqual(good);
  expect(() => parse(said({ rank: ["A", "A"] }), ["A", "B"])).toThrow("letters");
  expect(() => parse(said({ scores: { A: [1] } }), ["A", "B"])).toThrow("letters");
  expect(() => parse(said({ scores: { A: [1], B: [1] } }), ["A", "B"])).toThrow("five scores");
  expect(() =>
    parse(said({ scores: { A: [0, 1, 1, 1, 1], B: [1, 1, 1, 1, 1] } }), ["A", "B"]),
  ).toThrow();
  expect(() => parse("I can't.", ["A"])).toThrow();
});

test("only a clear yes starts it", () => {
  expect(["yes", "y", " YES "].map(agreed)).toEqual([true, true, true]);
  expect(["", null, "no", "yeah no", "ok", "yes?"].some((a) => agreed(a))).toBe(false);
});

test("what drew a shot is read from the tools that worked", () => {
  const tool = (name: string, input: object, state = "done") =>
    ({ id: name, at: 0, kind: "tool", name, state, input }) as Parameters<typeof drewWith>[0][0];
  expect(
    drewWith([
      tool("Write", { file_path: "/x/shot.swift", content: "import Metal" }),
      tool("Bash", { command: "blender -b" }, "failed"),
    ]),
  ).toEqual(["Swift", "Metal"]);
  // At the start of a later line too.
  expect(
    drewWith([
      tool("Write", { file_path: "/x/a", content: "import AppKit\nimport Metal" }),
      tool("Bash", { command: "cd /x\nblender -b\npython3 a" }),
    ]),
  ).toEqual(["Blender", "Metal", "Python"]);
  expect(drewWith([tool("mcp__mockingbird__motion", { script: "/x/a.html" })])).toEqual(["motion"]);
});

test("what's left is counted and priced, and a new row is judged beside the old ones", () => {
  const s = store(join(dir, "left"));
  const ten = Object.keys(SHOTS);
  expect(price(todo(s, "before", ten))).toContain(
    "10 shots to draw and 30 judgings: about 2.5 hours",
  );
  s.saveDrawn("before", "s04", drawn);
  const judging = { judge: "j", rank: [], why: {}, scores: {} };
  for (const n of [0, 1, 2]) s.saveJudged("s04", n, { ...judging, rows: ["test", "before"] });
  expect(todo(s, "before", ["s04"])).toEqual({ draw: [], judgings: 0 });
  expect(todo(s, "after", ["s04"])).toEqual({ draw: ["s04"], judgings: 3 });
});

test("the table compares each shot with the test's clip, and a missing clip loses", () => {
  const s = store(join(dir, "table"));
  const now = { engine: "abc", model: "opus", effort: "high", sdk: "/sdk" };
  s.settle("after", now);
  s.saveDrawn("after", "s04", drawn);
  s.saveDrawn("after", "s05", { ...drawn, clip: false, why: "it made no video" });
  const five = (n: number): number[] => Array(5).fill(n);
  const rest = { judge: "j", rows: ["test", "after"], rank: ["test", "after"], costUsd: 0.1 };
  s.saveJudged("s04", 0, {
    ...rest,
    scores: { test: five(8), after: five(7) },
    why: { after: "<b>" },
  });
  s.saveJudged("s05", 0, { ...rest, scores: { test: five(8), after: five(1) }, why: {} });
  const table = report(s);
  expect(table).toContain("| after | 2 of 10 | 4.0 | -4.0 | 1 | 24 | 6 | 2 | $3.00 |");
  expect(table).toContain("| s05 | 8.0 | 1.0 (no clip: it made no video, 12 min) |");
  expect(table).toContain("engine abc, opus, effort high, used claude-opus-5-6, SDKROOT /sdk");
  expect(sheet(s)).toContain("&lt;b>");
  // Another model can't be put beside it. Another engine can, for the before row only.
  expect(() => s.check("before", { ...now, model: "sonnet" })).toThrow("with model opus");
  expect(() => s.check("after-bar", { ...now, engine: "def" })).toThrow("with engine abc");
  expect(() => s.check("before", { ...now, engine: "def" })).not.toThrow();
});

test("each shot has one clip in the test's folder", () => {
  const clips = join(dir, "clips");
  mkdirSync(clips);
  for (const name of ["s04-opus-F.mp4", "s05-a.mp4", "s05-b.mp4"])
    writeFileSync(join(clips, name), "");
  expect(clipIn(clips, "s04")).toEndWith("s04-opus-F.mp4");
  expect(() => clipIn(clips, "s05")).toThrow("has 2 clips");
  expect(() => clipIn(clips, "s06")).toThrow("has 0 clips");
});

test("a folder is in another by its path, not by how its name starts", () => {
  const own = join(dir, ".mockingbird");
  for (const name of [".mockingbird/bin", ".mockingbird-eval", "..x"]) {
    mkdirSync(join(dir, name), { recursive: true });
  }
  const at = [own, join(own, "bin"), join(dir, ".mockingbird-eval"), dir, join(dir, "..x")];
  expect(at.map((path) => isIn(path, own))).toEqual([true, true, false, false, false]);
  expect(isIn(dir, join(dir, "gone"))).toBe(false);
});

test("a shot drawn again is judged again, and a result that can't be read is named", () => {
  const s = store(join(dir, "again"));
  s.saveDrawn("after", "s04", drawn);
  const rows = ["test", "after"];
  s.saveJudged("s04", 0, { judge: "j", rows, rank: [], why: {}, scores: {} });
  s.saveDrawn("after", "s04", drawn);
  expect(s.judged("s04", 0)).toBeUndefined();
  const file = join(dir, "again/after/s04.json");
  writeFileSync(file, "{");
  expect(() => s.drawn("after", "s04")).toThrow(file);
});

test("the contact sheet shows no picture of an earlier try once a shot has no clip", () => {
  const s = store(join(dir, "sheet"));
  for (const row of ["test", "after"]) {
    save(s.clip(row, "s01"), "a clip");
    save(s.picture(row, "s01"), "a picture");
  }
  s.saveDrawn("after", "s01", drawn);
  expect(sheet(s, ["s01"])).toContain("after/s01.mp4");
  s.saveDrawn("after", "s01", { ...drawn, clip: false, why: "it ran out of time" });
  const page = sheet(s, ["s01"]);
  expect(page).toContain("it ran out of time");
  expect(page).not.toMatch(/after\/s01\.mp4|s01-after\.jpg/);
  expect(page).toContain("s01-test.jpg");
});

test("a test can't make a real judge", () => {
  expect(() => claudeJudge("/bin/claude", "x")).toThrow("never started");
});

test("the engine still starts its own sandbox where the copy leaves it out", async () => {
  expect(await Bun.file(join(import.meta.dir, "../..", NESTED)).text()).toContain(NEST);
});

test("the workspace takes the model by its short name, and Claude is told which one that is", () => {
  const { model, env } = pinned("claude-opus-5-6");
  expect(agentInfo(claude()).models).toContain(model);
  expect(env).toEqual({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-6" });
  expect(() => pinned("opus")).toThrow("full name");
});
