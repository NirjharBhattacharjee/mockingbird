import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Conversation } from "../conversation.ts";
import { inBox } from "../shots/draw.ts";
import type { AskJudge } from "../shots/judge.ts";
import { BRIEFS } from "./briefs.ts";
import { engineAt } from "./engine.ts";
import { parse } from "./judge.ts";
import { pick } from "./pictures.ts";
import { price, run, todo } from "./run.ts";
import { store } from "./store.ts";

/** `eval:spread` with made-up videos and judges: no model is called. */
const settings = { base: "1".repeat(40), head: "2".repeat(40), model: "m", effort: "e", sdk: "s" };

test("a judge's answer must name every opening, with four scores from 1 to 5", () => {
  const good = `Here: {"ideas":{"A":1,"B":1},"scores":{"A":[1,2,3,4],"B":[5,5,5,5]}}`;
  expect(parse(good, ["A", "B"]).ideas).toEqual({ A: 1, B: 1 });
  expect(() => parse(good, ["A", "B", "C"])).toThrow("letters");
  expect(() => parse(good.replace("[5,5,5,5]", "[9,5,5,5]"), ["A", "B"])).toThrow("four scores");
});

test("six stills, evenly", () => expect(pick(144)).toEqual([12, 36, 60, 84, 108, 132]));

test("a first run is 12 runs and 4 judgings, and says so", () => {
  const left = todo(store("/nowhere"), 3);
  expect([left.draw.length, left.judgings]).toEqual([12, 4]);
  expect(price(left)).toStartWith("12 runs of your agent and 4 judgings: about 34 minutes");
});

test("an --out keeps its versions", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-spread-"));
  store(dir).settle(settings);
  expect(() => store(dir).settle({ ...settings, head: "3" })).toThrow("started with head");
  rmSync(dir, { recursive: true, force: true });
});

test("a version's engine is its commit's files, made once", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-spread-"));
  const repo = join(import.meta.dir, "../..");
  let installs = 0;
  const at = () => engineAt(repo, "HEAD", dir, () => void installs++);
  expect(existsSync(join(at(), "package.json"))).toBe(true);
  at();
  expect(installs).toBe(1);
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!Bun.which("ffmpeg"))("with made-up videos", () => {
  let dir = "";
  const clips: Uint8Array[] = [];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-spread-"));
    for (const [n, source] of ["testsrc2", "smptebars"].entries()) {
      const file = join(dir, `${n}.mp4`);
      const from = ["-f", "lavfi", "-i", `${source}=s=192x108:r=24:d=1`, "-pix_fmt", "yuv420p"];
      Bun.spawnSync(["ffmpeg", "-v", "error", ...from, file]);
      clips.push(new Uint8Array(readFileSync(file)));
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const made = (clip?: Uint8Array): Conversation => ({
    ...{ items: [], clip, minutes: 2, costUsd: 0.5, models: ["m"] },
    ...{ asked: { permissions: 0, questions: 0 }, end: "finished" },
  });
  /** One idea for all, and higher scores the earlier the letter. */
  let judgings = 0;
  const ask: AskJudge = async ({ text }) => {
    judgings++;
    const letters = /openings ([A-Z, ]+)\./.exec(text)?.[1]?.split(", ") ?? [];
    expect(text).not.toMatch(/\bbase\b|\bhead\b/);
    const ideas = Object.fromEntries(letters.map((l) => [l, 1]));
    const scores = Object.fromEntries(letters.map((l) => [l, [4, 4, 4, 4]]));
    return { said: JSON.stringify({ ideas, scores }), costUsd: 0.1 };
  };

  // Judging makes its folder as the box does, which is macOS only.
  const onMac = test.skipIf(process.platform !== "darwin");

  onMac(
    "two sheets a talk and the table, and a second time nothing is done again",
    async () => {
      const out = join(dir, "out");
      const drawn: string[] = [];
      const said: string[] = [];
      const go = () =>
        run({
          ...{ store: store(out), settings, runs: 2, ask, log: (l) => void said.push(l) },
          // The second run of `head` makes no video.
          draw: async (version) => {
            const n = drawn.filter((v) => v === version).length;
            drawn.push(version);
            return made(version === "head" && n >= 2 ? undefined : clips[n % 2]);
          },
        });
      await go();
      expect(drawn).toHaveLength(8);
      expect(judgings).toBe(4);
      for (const brief of Object.keys(BRIEFS)) {
        for (const version of ["base", "head"]) {
          expect(existsSync(join(out, "sheets", `${brief}-${version}.jpg`))).toBe(true);
        }
      }
      const table = readFileSync(join(out, "table.md"), "utf8");
      expect(table).toContain("| base (11111111) | 1.0 | 1.0 | 4.0 | 4.0 | 4.0 | 4.0 | 4 of 4 |");
      expect(table).toContain("| head (22222222) | 1.0 | 1.0 | 4.0 | 4.0 | 4.0 | 4.0 | 2 of 4 |");
      await go();
      expect([drawn.length, judgings]).toEqual([8, 4]);
    },
    60_000,
  );

  onMac(
    "a conversation in the box gives a video",
    async () => {
      const server = join(import.meta.dir, "../shots/fixture-server.ts");
      const clip = join(dir, "0.mp4");
      const c = await inBox("Make an opening.", {
        command: () => [process.execPath, server, "clip"],
        ...{ agent: "scripted", minutes: 1, sdk: "/none", env: { CLIP: clip } },
        reads: [join(import.meta.dir, "../.."), dirname(process.execPath), dir],
      });
      expect([c.end, c.clip?.length]).toEqual(["finished", clips[0]?.length]);
    },
    60_000,
  );
});
