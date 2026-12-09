import { afterEach, expect, test } from "bun:test";
import { edit, load, wordList } from "@mockingbird/timeline";
import type { CaptionWords } from "@mockingbird/wire";
import type { AskEngine } from "../src/workspace/engine.ts";
import { parseWords } from "../src/workspace/words.ts";
import { CLIP, cleanup, NOT_PLAIN, setup } from "./workspace-setup.ts";

/** Fixing a misheard caption word by hand (#408): the words from the engine, the fix as a version. */

afterEach(cleanup);

/** "Gemini" heard as "Jemini" in the footage. */
const HEARD = [
  { word: " Today", start: 0, end: 0.4 },
  { word: " Jemini", start: 0.5, end: 0.9 },
  { word: " ships.", start: 0.95, end: 1.3 },
];
const words = (path: string) => (path.endsWith("a.mp4") ? HEARD : []);

/** A stand-in for the thread's engine: its word list and its edit, on the words above. */
function engine(fail?: string) {
  const asked: Parameters<AskEngine>[0][] = [];
  const ask: AskEngine = async (o) => {
    asked.push(o);
    if (fail) throw new Error(fail);
    const file = o.args.project as string;
    if (o.name === "transcribe") return wordList(load(file).project, file, words);
    edit(file, o.args.ops as unknown[], words);
    return "saved";
  };
  return { ask, asked };
}

const CAPTIONED = [
  { op: "add", type: "clip", path: CLIP, from: 0, to: 2 },
  { op: "set", captions: { perCue: 3 } },
];

async function captioned(fail?: string) {
  const e = engine(fail);
  const s = await setup({ first: CAPTIONED, ask: e.ask });
  const headers = { authorization: `Bearer ${s.r.token}` };
  const words = async (name = "Film") => {
    const res = await fetch(`${s.base}/api/threads/${s.thread}/captions?video=${name}`, {
      headers,
    });
    return { status: res.status, json: (await res.json()) as CaptionWords & { error?: string } };
  };
  return { ...s, ...e, words };
}

test("a captioned video's words come from its engine, with clip and time", async () => {
  const { words, asked, dir, file } = await captioned();
  const got = await words();
  expect(got.status).toBe(200);
  expect(got.json.words).toEqual([
    { clip: "c1", at: 0.2, t: 0.2, word: "Today" },
    { clip: "c1", at: 0.7, t: 0.7, word: "Jemini" },
    { clip: "c1", at: 1.125, t: 1.13, word: "ships." },
  ]);
  // Asked as an agent asks, in the thread's folder, of the thread's own copy of the video.
  expect(asked).toMatchObject([{ name: "transcribe", dir, args: { project: file, words: true } }]);
});

test("words aren't asked for a video with no captions, or one that isn't there", async () => {
  const e = engine();
  const { r, base, thread } = await setup({ ask: e.ask });
  const get = async (name: string) => {
    const res = await fetch(`${base}/api/threads/${thread}/captions?video=${name}`, {
      headers: { authorization: `Bearer ${r.token}` },
    });
    return [res.status, ((await res.json()) as { error: string }).error];
  };
  expect(await get("Film")).toEqual([404, "This video has no captions."]);
  expect(await get("Nope")).toEqual([404, "That video isn't in this thread. Reload the page."]);
  expect(e.asked).toEqual([]);
});

test("an engine that can't hear the words is said in plain words", async () => {
  const { words } = await captioned("whisper-server didn't answer at /some/path");
  const got = await words();
  expect(got.status).toBe(502);
  expect(got.json.error).toContain("The words couldn't be read.");
  expect(got.json.error).not.toMatch(NOT_PLAIN);
});

test("a word fixed by hand is the engine's edit, saved as a version and drafted", async () => {
  const { words, hand, asked, file, video, engine: drafts } = await captioned();
  const before = (await video()).versions.length;
  const jemini = (await words()).json.words[1];
  const ok = await hand([{ op: "fix_word", clip: jemini?.clip, at: jemini?.at, word: " Gemini " }]);
  expect(ok).toEqual({ status: 200, json: {} });
  expect(asked[1]).toMatchObject({
    name: "edit",
    args: { project: file, ops: [{ op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" }] },
  });
  expect((await words()).json.words.map((w) => w.word)).toEqual(["Today", "Gemini", "ships."]);
  const v = await video();
  expect(v.versions.length).toBe(before + 1);
  expect(v.versions[0]?.changes.map((c) => c.text)).toEqual([
    'A word in the captions now reads "Gemini"',
  ]);
  // The picture follows, as after any change by hand.
  expect(drafts.asked.at(-1)?.file).toBe(file);
});

test("a fix the page can't make is refused before the engine is asked", async () => {
  const { hand, asked } = await captioned();
  const fix = { op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" };
  const refused = async (ops: unknown[]) => {
    const r = await hand(ops);
    expect(r.status).toBe(400);
    expect(r.json.error as string).not.toMatch(NOT_PLAIN);
    return r.json.error;
  };
  expect(await refused([fix, { op: "remove", id: "c1" }])).toBe("Fix one word at a time.");
  expect(await refused([{ ...fix, clip: "c9" }])).toContain("isn't there any more");
  expect(await refused([{ ...fix, word: "*Gemini*" }])).toContain("can't have { } < > or *");
  expect(await refused([{ ...fix, word: " " }])).toContain("couldn't be read");
  expect(await refused([{ ...fix, word: "x".repeat(101) }])).toContain("couldn't be read");
  expect(await refused([{ op: "fix_word", clip: "c1", word: "Gemini" }])).toContain(
    "couldn't be read",
  );
  expect(await refused([{ ...fix, look: { approved: true } }])).toContain("couldn't be read");
  expect(asked).toEqual([]);
});

test("the engine's refusal of a fix is said in plain words", async () => {
  const { hand, video } = await captioned("ops[0]: fix_word: no word is said 1.9s into c1");
  const before = (await video()).versions.length;
  const r = await hand([{ op: "fix_word", clip: "c1", at: 1.9, word: "Gemini" }]);
  expect(r).toEqual({
    status: 400,
    json: { error: "No word is said there any more. Reload the page." },
  });
  expect((await video()).versions.length).toBe(before);
});

test("the word list reads back what the engine wrote, a word with spaces too", () => {
  const text = ["p.json: every word", "0:01.40\tc2\t0.05\tNew York", "bad line", ""].join("\n");
  expect(parseWords(text)).toEqual([{ clip: "c2", at: 0.05, t: 1.4, word: "New York" }]);
});
