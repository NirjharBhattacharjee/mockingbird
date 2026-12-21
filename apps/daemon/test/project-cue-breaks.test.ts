import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { compile, edit, load } from "@mockingbird/timeline";
import { cutCaptions, wordCaptions } from "../src/captions/cues.ts";
import { captionsTools } from "../src/captions/tools.ts";
import { asrChoice } from "../src/runtime.ts";
import { heardFile } from "../src/transcript/words.ts";

/**
 * #741: a project keeps `maxSeconds` and `pauseSeconds`, so `render(project)` breaks cues where the
 * `captions` tool would for the same words. The words are put in the word cache by hand, so nothing
 * is transcribed.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-cue-breaks-"));
const saved = {
  home: process.env.MOCKINGBIRD_HOME,
  model: process.env.MOCKINGBIRD_ASR_MODEL,
  language: process.env.MOCKINGBIRD_LANGUAGE,
};
const restore = (k: string, v: string | undefined) => {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
};
// A word each half second, 0.3 s of quiet after each: a pause for 0.2, none for the default 0.5.
const said = ["a", "b", "c", "d", "e"].map((word, i) => ({
  word,
  start: i * 0.5,
  end: i * 0.5 + 0.2,
}));
const project = join(dir, "edit.json");
const lines = (srt: string) => srt.split("\n\n").map((b) => b.split("\n").slice(1).join(" "));
const tool = captionsTools(() => {})[0] as { run: (a: Record<string, unknown>) => Promise<string> };
/** The cues `render` draws for the project as it is on disk. */
const rendered = async () => {
  const { project: p } = load(project);
  const cut = compile(p, dirname(project));
  return lines(await cutCaptions(cut, () => {}, cut.captions ?? {}, p.transcription));
};

beforeAll(() => {
  const home = join(dir, "home");
  mkdirSync(join(home, "models"), { recursive: true });
  writeFileSync(join(home, "models", "fake.bin"), "");
  process.env.MOCKINGBIRD_HOME = home;
  process.env.MOCKINGBIRD_ASR_MODEL = "fake.bin";
  process.env.MOCKINGBIRD_LANGUAGE = "en";
  writeFileSync(join(dir, "talk.mp4"), "not a video: its words are cached");
  const { whisperModel, language } = asrChoice();
  const file = heardFile(join(dir, "talk.mp4"), whisperModel, language);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ covered: [{ from: 0, to: 100 }], words: said, gaps: [] }));
  edit(project, [{ op: "add", type: "clip", path: "talk.mp4", from: 0, to: 5 }]);
});
afterAll(() => {
  restore("MOCKINGBIRD_HOME", saved.home);
  restore("MOCKINGBIRD_ASR_MODEL", saved.model);
  restore("MOCKINGBIRD_LANGUAGE", saved.language);
  rmSync(dir, { recursive: true, force: true });
});

const asr = said.map((w) => ({
  word: w.word,
  startMs: w.start * 1000,
  endMs: w.end * 1000,
  probability: 1,
}));
const byTool = (o: object) =>
  lines(wordCaptions([{ from: 0, to: 5 }], [asr], { perCue: 8, lit: false, ...o }));

test("a project without them breaks cues at the defaults, as before", async () => {
  edit(project, [{ op: "set", captions: { perCue: 8, lit: false } }]);
  expect(await rendered()).toEqual(byTool({}));
  expect(await rendered()).toHaveLength(2); // the 0.3 s of quiet is no pause at 0.5 s
  expect(lines(await tool.run({ project }))).toEqual(await rendered());
});

test("a project's pauseSeconds 0.2 gives the cues the tool gives for the same words", async () => {
  edit(project, [{ op: "set", captions: { perCue: 8, lit: false, pauseSeconds: 0.2 } }]);
  const cues = await rendered();
  expect(cues).toEqual(byTool({ pauseSeconds: 0.2 }));
  expect(cues).toHaveLength(5);
  // The tool with the project reads it, and a call's own value still wins.
  expect(lines(await tool.run({ project }))).toEqual(cues);
  expect(lines(await tool.run({ project, pauseSeconds: 0.5 }))).toHaveLength(2);
});

test("a project's maxSeconds breaks the cues too, and changing either changes them", async () => {
  edit(project, [{ op: "set", captions: { perCue: 8, lit: false, maxSeconds: 0.6 } }]);
  const cues = await rendered();
  expect(cues).toEqual(byTool({ maxSeconds: 0.6 }));
  expect(cues).not.toEqual(byTool({}));
});

test("a save round trip keeps both fields, and a wrong value is refused", () => {
  edit(project, [{ op: "set", captions: { maxSeconds: 2, pauseSeconds: 0.2 } }]);
  expect(load(project).project.captions).toEqual({ maxSeconds: 2, pauseSeconds: 0.2 });
  // Setting another field keeps the file readable and the two as they were: set replaces captions as given.
  for (const [field, value, range] of [
    ["pauseSeconds", 9, "0.05 to 5"],
    ["pauseSeconds", 0, "0.05 to 5"],
    ["maxSeconds", 20, "0.3 to 10"],
    ["maxSeconds", "long", "0.3 to 10"],
  ] as const)
    expect(() => edit(project, [{ op: "set", captions: { [field]: value } }])).toThrow(
      `captions.${field} must be a number from ${range}`,
    );
  expect(load(project).project.captions).toEqual({ maxSeconds: 2, pauseSeconds: 0.2 });
});

test("the tool refuses a wrong value of its own as before", async () => {
  await expect(tool.run({ project, pauseSeconds: 9 })).rejects.toThrow(
    "pauseSeconds must be from 0.05 to 5",
  );
});
