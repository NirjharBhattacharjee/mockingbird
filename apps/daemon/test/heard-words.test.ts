import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseSrt } from "@mockingbird/captions";
import { mcpTools } from "../src/mcp/tools.ts";
import { asrChoice } from "../src/runtime.ts";
import { withStore } from "../src/transcript/dictionary.ts";
import { heardFile } from "../src/transcript/words.ts";
import { BUSY } from "../src/turn.ts";
import { parseWords } from "../src/workspace/words.ts";
import { takePlaces } from "./turn-setup.ts";

/**
 * What every tool makes of a project's words: phrases from the dictionary (#885), and a word of
 * warning when an English-only model heard another language (#884). The words are put in the word
 * cache by hand, so nothing is transcribed.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-heard-"));
const KEYS = ["MOCKINGBIRD_HOME", "MOCKINGBIRD_ASR_MODEL", "MOCKINGBIRD_LANGUAGE"] as const;
const saved = KEYS.map((k) => process.env[k]);
const tools = mcpTools(
  async () => ({}),
  () => {},
);
const call = (name: string, args: Record<string, unknown>) =>
  (tools.find((t) => t.name === name) as (typeof tools)[number]).run(args);

/** A project of one clip whose source, a new one each time, says `text` in `language`. */
let n = 0;
let raw = "";
function talk(text: string, language = "en", more: object = {}) {
  n += 1;
  process.env.MOCKINGBIRD_LANGUAGE = language;
  const source = join(dir, `talk${n}.mp4`);
  writeFileSync(source, "not a video: its words are cached");
  const { whisperModel } = asrChoice();
  raw = heardFile(source, whisperModel, language === "auto" ? "auto []" : language);
  mkdirSync(dirname(raw), { recursive: true });
  const words = text
    .split(" ")
    .map((word, i) => ({ word, start: i * 0.4, end: Math.round(i * 400 + 300) / 1000 }));
  writeFileSync(raw, JSON.stringify({ covered: [{ from: 0, to: 60 }], words, gaps: [], ...more }));
  const project = join(dir, `edit${n}.json`);
  const clips = [{ id: "c1", path: `talk${n}.mp4`, from: 0, to: 20 }];
  return { project, make: (fields: object = {}) => writeProject(project, { clips, ...fields }) };
}
const writeProject = (file: string, fields: object) => {
  writeFileSync(file, JSON.stringify({ version: 1, inserts: [], texts: [], audio: [], ...fields }));
  return file;
};
const cues = (srt: string) => parseSrt(srt).map((c) => c.text);
const words = async (project: string) =>
  parseWords(await call("transcribe", { project, words: true })).map((w) => w.word);

beforeAll(() => {
  const home = join(dir, "home");
  mkdirSync(join(home, "models"), { recursive: true });
  writeFileSync(join(home, "models", "ggml-base.en.bin"), "");
  process.env.MOCKINGBIRD_HOME = home;
  process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
  withStore(
    (s) =>
      s.addTerms([
        { term: "TheSoftware", heard: "the software" },
        { term: "Catppuccin", heard: "cat puck" },
        { term: "Gemini Pro Max", heard: "geminipro max" },
        { term: "Nirjhar Bhattacharjee" },
      ]),
    home,
  );
});
beforeEach(() => {
  process.env.MOCKINGBIRD_LANGUAGE = "en";
});
afterAll(() => {
  KEYS.forEach((k, i) => {
    if (saved[i] === undefined) delete process.env[k];
    else process.env[k] = saved[i];
  });
  rmSync(dir, { recursive: true, force: true });
});

test("captions, the word list and the transcript all have the phrase (#885)", async () => {
  const project = talk("we open the software by Nurj Harbada Charjee now").make();
  const before = readFileSync(raw, "utf8");
  const srt = await call("captions", { project, lit: false, maxSeconds: 10 });
  expect(cues(srt)).toEqual(["we open TheSoftware", "by Nirjhar Bhattacharjee", "now"]);
  expect(await words(project)).toEqual([
    ...["we", "open", "TheSoftware", "by"],
    ...["Nirjhar Bhattacharjee", "now"],
  ]);
  expect(await call("transcribe", { project })).toContain(
    "we open TheSoftware by Nirjhar Bhattacharjee now",
  );
  // The words kept are the ones heard, so an entry taken out again leaves no trace.
  expect(readFileSync(raw, "utf8")).toBe(before);
});

test("words already kept wait for no other video, and ones still to hear do (#1360)", async () => {
  const free = takePlaces(process.env.MOCKINGBIRD_HOME as string);
  process.env.MOCKINGBIRD_TURN_WAIT_MS = "1";
  try {
    expect(await words(talk("we open it").make())).toEqual(["we", "open", "it"]);
    const half = talk("we open it", "en", { covered: [{ from: 0, to: 10 }] }).make();
    await expect(words(half)).rejects.toThrow(BUSY);
  } finally {
    delete process.env.MOCKINGBIRD_TURN_WAIT_MS;
    free();
  }
});

test("a phrase lights as one, on a cue that shows no more words than asked (#885)", async () => {
  const project = talk("so geminipro max is out").make();
  const srt = await call("captions", { project, maxSeconds: 10, perCue: 3 });
  expect(cues(srt)).toEqual(["*so*", "*Gemini Pro Max*", "*is* out", "is *out*"]);
});

test("cut_words takes a phrase as it's shown, whole (#885)", async () => {
  const project = talk("we open the software by hand").make();
  await expect(
    call("edit", { project, ops: [{ op: "cut_words", text: "software" }] }),
  ).rejects.toThrow(`"software" isn't said`);
  const out = await call("edit", { project, ops: [{ op: "cut_words", text: "TheSoftware" }] });
  expect(out).toContain('cut "TheSoftware" (1 word');
  expect(await words(project)).toEqual(["we", "open", "by", "hand"]);
});

test("fix_word fixes a phrase as one word, and back again (#885)", async () => {
  const project = talk("we open the software by hand").make();
  const fix = (text: string, word: string) =>
    call("edit", { project, ops: [{ op: "fix_word", text, word }] });
  await fix("TheSoftware", "Blender");
  const [saved] = JSON.parse(readFileSync(project, "utf8")).words;
  expect(saved).toEqual({ path: `talk${n}.mp4`, at: 0.8, to: 1.5, word: "Blender" });
  expect(await words(project)).toEqual(["we", "open", "Blender", "by", "hand"]);
  await fix("Blender", "TheSoftware");
  expect(JSON.parse(readFileSync(project, "utf8")).words).toBeUndefined();
});

test("an edit saved with a word of the phrase fixed by hand reads as it did (#885)", async () => {
  const t = talk("we open cat puck by hand");
  const path = `talk${n}.mp4`;
  const project = t.make({ words: [{ path, at: 1.2, word: "theme" }] });
  expect(await words(project)).toEqual(["we", "open", "cat", "theme", "by", "hand"]);
  // Put back as heard, the phrase is the dictionary's again.
  await call("edit", {
    project,
    ops: [{ op: "fix_word", text: "theme", word: "puck" }],
  });
  expect(JSON.parse(readFileSync(project, "utf8")).words).toBeUndefined();
  expect(await words(project)).toEqual(["we", "open", "Catppuccin", "by", "hand"]);
});

test("an edit saved with the phrase's first word fixed keeps the words after it (#885)", async () => {
  const t = talk("we open cat puck by hand");
  const project = t.make({ words: [{ path: `talk${n}.mp4`, at: 0.8, word: "bat" }] });
  expect(await words(project)).toEqual(["we", "open", "bat", "puck", "by", "hand"]);
  const srt = await call("captions", { project, lit: false, maxSeconds: 10, perCue: 8 });
  expect(cues(srt)).toEqual(["we open bat puck by hand"]);
  expect(await call("transcribe", { project })).toContain("we open bat puck by hand");
});

test("a saved edit with a cut inside a phrase shows the words that are heard (#885)", async () => {
  const t = talk("we open cat puck by hand");
  // "cat" is said from 0.8 to 1.1 s, "puck" from 1.2 to 1.5.
  for (const [from, to, want] of [
    [0, 1.15, "we open cat"],
    [1.15, 20, "puck by hand"],
    [0, 20, "we open Catppuccin by hand"],
    // Over the edges of the phrase, but not past the middle of a word.
    [0.85, 1.45, "Catppuccin"],
    [0.85, 1.3, "cat"],
  ] as const) {
    const project = t.make({ clips: [{ id: "c1", path: `talk${n}.mp4`, from, to }] });
    const srt = await call("captions", { project, lit: false, maxSeconds: 10, perCue: 8 });
    expect(cues(srt)).toEqual([want]);
    expect((await words(project)).join(" ")).toBe(want);
    expect(await call("transcribe", { project })).toContain(want);
  }
  // cut_words takes what's shown: the half phrase, not the name.
  const clips = [{ id: "c1", path: `talk${n}.mp4`, from: 0, to: 1.15 }];
  const project = t.make({ clips });
  await call("edit", { project, ops: [{ op: "cut_words", text: "cat" }] });
  expect(await words(project)).toEqual(["we", "open"]);
});

test("a part of a name is refused with the name, by cut_words and fix_word (#885)", async () => {
  const project = talk("cat puck by Nurj Harbada Charjee now").make();
  for (const [text, name] of [
    ["puck", "Catppuccin"],
    ["harbada", "Nirjhar Bhattacharjee"],
    ["Bhattacharjee", "Nirjhar Bhattacharjee"],
  ])
    for (const op of [{ op: "cut_words" }, { op: "fix_word", word: "x" }])
      await expect(call("edit", { project, ops: [{ ...op, text }] })).rejects.toThrow(
        `"${text}" is part of "${name}" in c1, which is cut or fixed whole`,
      );
});

test("an English-only model says it made up another language's words, once a source (#884)", async () => {
  const project = talk("Namaste Dosto Ajham video", "hi").make();
  const srt = await call("captions", { project });
  expect(srt).toStartWith(
    "Caution: ggml-base.en.bin only knows English, so the words it heard in hindi are made up. Don't cut on them",
  );
  // Passed on to render as it is, the note is no caption.
  expect(cues(srt)[0]).toBe("*Namaste* Dosto Ajham");
  for (const args of [{ project }, { project, words: true }])
    expect(await call("transcribe", args)).not.toContain("only knows English");
  expect(await call("captions", { project })).not.toContain("only knows English");
  // Another source, another note, and the workspace still reads its words.
  const next = talk("Namaste Dosto", "hi").make();
  const list = await call("transcribe", { project: next, words: true });
  expect(list).toStartWith("Caution: ggml-base.en.bin");
  expect(parseWords(list).map((w) => w.word)).toEqual(["Namaste", "Dosto"]);
});

test("cut_words says it too, when its quote isn't found among made-up words (#884)", async () => {
  const project = talk("Namaste Dosto Ajham", "hi").make();
  const cut = (text: string) =>
    call("edit", { project, ops: [{ op: "cut_words", text }] }).catch((e) => String(e.message));
  expect(await cut("नमस्ते दोस्तों")).toMatch(/isn't said in the cut[\s\S]*only knows English/);
  expect(await cut("Dosto")).not.toContain("only knows English");
});

test("on auto it says it can't tell; in English, or with a model that knows more, nothing (#884)", async () => {
  expect(await call("captions", { project: talk("hello there", "auto").make() })).toStartWith(
    "Note: ggml-base.en.bin only knows English and can't tell when another language is spoken.",
  );
  const quiet = [
    talk("hello there").make(),
    // Detected as English, and heard with a model that isn't English-only.
    talk("hello there", "auto", { language: "en", model: "ggml-base.en.bin" }).make(),
    talk("namaste", "auto", { language: "hi", model: "ggml-large-v3-q5_0.bin" }).make(),
  ];
  process.env.MOCKINGBIRD_LANGUAGE = "en";
  expect(await call("captions", { project: quiet[0] as string })).toStartWith("1\n");
  process.env.MOCKINGBIRD_LANGUAGE = "auto";
  for (const project of quiet.slice(1))
    expect(await call("captions", { project })).toStartWith("1\n");
});
