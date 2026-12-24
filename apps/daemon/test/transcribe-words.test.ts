import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { align } from "../src/transcript/align.ts";
import {
  chunks,
  MAX_WORDS,
  timedLines,
  timedWords,
  transcribe,
  wordPage,
} from "../src/transcript/transcribe.ts";
import { uncovered, union } from "../src/transcript/words.ts";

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

test("chunks speech into pieces no longer than the limit, keeping their place in the file", () => {
  const seg = (start: number, end: number) => ({ startSample: start, endSample: end });
  expect(chunks([seg(0, 10), seg(12, 25), seg(26, 40), seg(100, 105)], 30)).toEqual([
    seg(0, 25),
    seg(26, 40),
    seg(100, 105),
  ]);
  // One segment longer than the limit stays whole: Whisper takes it in windows.
  expect(chunks([seg(0, 50)], 30)).toEqual([seg(0, 50)]);
});

test("long speech gets a new timestamped line at a sentence end after 20s, and always by 60s", () => {
  const w = (word: string, startMs: number) => ({
    word,
    startMs,
    endMs: startMs + 200,
    probability: 1,
  });
  const words = [
    w(" One.", 0),
    w(" Two", 5_000),
    w(" three.", 21_000),
    w(" Four", 22_000),
    w(" five", 50_000),
    w(" six", 83_000),
  ];
  expect(timedLines(words, 600_000)).toEqual([
    { atMs: 600_000, text: "One. Two three." },
    { atMs: 622_000, text: "Four five" },
    { atMs: 683_000, text: "six" },
  ]);
});

test("joins Whisper's tokens into words with their times in the file, dropping non-speech", () => {
  const t = (word: string, startMs: number, endMs: number) => ({
    word,
    startMs,
    endMs,
    probability: 1,
  });
  const tokens = [
    t(" [BLANK_AUDIO]", 0, 400),
    t(" Hello", 500, 800),
    t(" dict", 900, 1100),
    t("ation", 1100, 1300),
    t(".", 1300, 1320),
  ];
  expect(timedWords(tokens, 60_000)).toEqual([
    t("Hello", 60_500, 60_800),
    t("dictation.", 60_900, 61_320),
  ]);
});

test("a sound tag of several words is dropped; a stray bracket takes nothing with it (#937)", () => {
  const texts = (tokens: string[]) =>
    timedWords(
      tokens.map((word, i) => ({ word, startMs: i, endMs: i + 1, probability: 1 })),
      0,
    ).map((w) => w.word);
  expect(texts([" [", "Music", " playing", "]", " Hello", " there", "."])).toEqual([
    "Hello",
    "there.",
  ]);
  expect(
    texts([" So", " [", "Music", " playing", " in", " the", " background", "].", " Hi"]),
  ).toEqual(["So", "Hi"]);
  expect(
    texts([" [", "Applause", " and", " music", "]", " [", "Audience", " laughs", "]"]),
  ).toEqual([]);
  expect(texts([" [", "Music", " playing", "]", "Hello"])).toEqual(["Hello"]);
  expect(texts(["好", "[", "音乐", "播放", "]", "你好"])).toEqual(["好", "你好"]);
  const talk = " one two three four five six seven eight nine".split(/(?= )/);
  expect(texts([" [", "so", ...talk, "]"])).toHaveLength(10);
  // A stray "[" doesn't reach for the end of the next tag.
  const stray = texts([" [", "so", " one", " two", " [", "Music", "]", " hi"]);
  expect(stray.join(" ").replace(/\W+/g, " ").trim()).toBe("so one two hi");
  const figure = texts([
    " See",
    " [",
    "the",
    " figure",
    " here",
    " [",
    "Loud",
    " applause",
    "]",
    " ok",
  ]);
  expect(figure.join(" ").replace(/\W+/g, " ").trim()).toBe("See the figure here ok");
});

test("a line ends at a sentence mark in any script (#937)", () => {
  const w = (word: string, startMs: number) => ({ word, startMs, endMs: startMs, probability: 1 });
  for (const mark of ["।", "॥", "؟", "۔", "。", "！", "？", ".”"])
    expect(timedLines([w(" a", 0), w(mark, 21_000), w(" b", 22_000)], 0)).toHaveLength(2);
});

test("words are placed by their DTW points and the silences, not Whisper's drifting times", () => {
  // The talk at 1:35 (#160), heard in a 30-second window: Whisper's times run
  // about 0.5 s early; DTW's points and silencedetect's pauses are measured.
  const heard = [
    ["same", 95.01, 95.27, 95.6],
    ["create", 95.4, 95.88, 96.2],
    ["uh", 96.02, 96.25, 97.16],
    ["create", 96.54, 97.32, 97.84],
    ["framework", 97.35, 98.68, 98.52],
  ].map(([word, start, end, at]) => ({
    word: word as string,
    start: start as number,
    end: end as number,
    at: [at, at] as [number, number],
  }));
  const gaps = [
    { from: 95.75, to: 95.92 },
    { from: 96.375, to: 97.054 },
    { from: 97.487, to: 97.74 },
    { from: 98.112, to: 98.196 },
    { from: 98.199, to: 98.318 },
    { from: 98.769, to: 99.547 },
  ];
  expect(align(heard, gaps).map((w) => [w.word, w.start, w.end])).toEqual([
    ["same", 95.01, 95.75],
    ["create", 95.92, 96.375],
    ["uh", 97.054, 97.487],
    ["create", 97.74, 98.112],
    ["framework", 98.318, 98.769],
  ]);
  // Without points, Whisper's times stand.
  expect(align([{ word: "x", start: 1, end: 2 }], gaps)).toEqual([{ word: "x", start: 1, end: 2 }]);
});

test("a word's DTW points come from its first and last token, offset to the file", () => {
  expect(
    timedWords(
      [
        { word: " gem", startMs: 0, endMs: 300, probability: 1, atMs: 360 },
        { word: "ini", startMs: 300, endMs: 600, probability: 1, atMs: 480 },
        { word: ",", startMs: 600, endMs: 610, probability: 1, atMs: 700 },
      ],
      1000,
    ),
  ).toEqual([
    {
      word: "gemini,",
      startMs: 1000,
      endMs: 1610,
      probability: 1,
      atMs: 1360,
      atEndMs: 1480,
    },
  ]);
});

test("the word cache hears only the stretches no call has heard yet", () => {
  expect(
    union(
      [
        { from: 10, to: 12 },
        { from: 0, to: 2 },
        { from: 1, to: 3 },
        { from: 14, to: 15 },
      ],
      2,
    ),
  ).toEqual([
    { from: 0, to: 3 },
    { from: 10, to: 15 },
  ]);
  expect(
    uncovered(
      [{ from: 0, to: 10 }],
      [
        { from: 2, to: 4 },
        { from: 6, to: 12 },
      ],
    ),
  ).toEqual([
    { from: 0, to: 2 },
    { from: 4, to: 6 },
  ]);
  expect(uncovered([{ from: 3, to: 5 }], [{ from: 0, to: 10 }])).toEqual([]);
});
