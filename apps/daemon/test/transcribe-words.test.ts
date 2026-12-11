import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_WORDS, transcribe, wordPage } from "../src/transcript/transcribe.ts";

/** `n` words, one every half second, each 400 ms long. */
const spoken = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    word: ` w${i}`,
    startMs: i * 500,
    endMs: i * 500 + 400,
    probability: 1,
  }));

test("a words call prints 400 words and says where the next one starts (#353)", () => {
  const { page, next } = wordPage(spoken(1000));
  expect(page).toHaveLength(MAX_WORDS);
  expect(page.at(-1)?.word).toBe(" w399");
  // Where w399 ends, before w400 starts.
  expect(next).toBe(199.9);
  expect(wordPage(spoken(400))).toEqual({ page: spoken(400) });
  expect(wordPage([])).toEqual({ page: [] });
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("transcribe words (integration)", () => {
  test("a long file comes in pages that join up (#353)", async () => {
    // The real models, but a home of its own, so the user's data.db is never opened.
    const dir = mkdtempSync(join(tmpdir(), "mb-words-"));
    const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
    try {
      const home = join(dir, "home");
      mkdirSync(home);
      const models = join(saved.home ?? join(homedir(), ".mockingbird"), "models");
      symlinkSync(models, join(home, "models"));
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      // hello.wav 40 times: about 500 words in 3 minutes.
      const long = join(dir, "long.wav");
      const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
      const made = Bun.spawnSync(
        ["ffmpeg", "-v", "error", "-y", "-stream_loop", "39", "-i", hello, "-c", "pcm_s16le", long],
        { stderr: "pipe" },
      );
      expect(made.stderr.toString()).toBe("");
      const wholeText = await transcribe(long, () => {});
      const whole = Number(/, (\d+) words,/.exec(wholeText)?.[1]);
      expect(whole).toBeGreaterThan(MAX_WORDS);

      const lines = (text: string) => text.split("\n").filter((l) => /^\[\d/.test(l));
      const first = await transcribe(long, () => {}, {}, true);
      expect(lines(first)).toHaveLength(MAX_WORDS);
      const from = Number(/Call again with `from`: ([\d.]+) for the rest\.$/.exec(first)?.[1]);
      expect(from).toBeGreaterThan(60);
      const rest = await transcribe(long, () => {}, { from }, true);
      expect(rest).not.toContain("Call again");
      // Nothing lost or heard twice at the join, give or take Whisper's own variation.
      expect(Math.abs(MAX_WORDS + lines(rest).length - whole)).toBeLessThanOrEqual(5);
    } finally {
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved.home;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      else process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
