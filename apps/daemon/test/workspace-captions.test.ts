import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { edit, load, wordList } from "@mockingbird/timeline";
import type { CaptionWords } from "@mockingbird/wire";
import { BUSY } from "../src/turn.ts";
import { type AskEngine, ENDED, engineCalls } from "../src/workspace/engine.ts";
import { Refuse } from "../src/workspace/refuse.ts";
import { parseWords } from "../src/workspace/words.ts";
import { CLIP, cleanup, NOT_PLAIN, setup, until } from "./workspace-setup.ts";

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

async function captioned(fail?: string, first: unknown[] = CAPTIONED) {
  const e = engine(fail);
  const s = await setup({ first, ask: e.ask });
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

test("words that wait too long for their turn say why, and so does a fix (#1360)", async () => {
  const asked: Parameters<AskEngine>[0][] = [];
  const ask: AskEngine = async (o) => {
    asked.push(o);
    throw new Refuse(503, BUSY);
  };
  const s = await setup({ first: CAPTIONED, ask });
  const res = await fetch(`${s.base}/api/threads/${s.thread}/captions?video=Film`, {
    headers: { authorization: `Bearer ${s.r.token}` },
  });
  expect([res.status, await res.json()]).toEqual([503, { error: BUSY }]);
  // Hearing them has no limit, only the wait.
  expect([asked[0]?.waitMs, asked[0]?.limitMs]).toEqual([30_000, undefined]);
  const fixed = await s.hand([{ op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" }]);
  expect(fixed).toEqual({ status: 503, json: { error: BUSY } });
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
  const text = [
    "p.json: every word",
    "0:01.40\tc2\t0.05\tNew York",
    "0:01.20\tc3\t-0.15\tsaid",
    "0:01.30\tc3\t\tnone",
    "bad line",
    "",
  ].join("\n");
  expect(parseWords(text)).toEqual([
    { clip: "c2", at: 0.05, t: 1.4, word: "New York" },
    { clip: "c3", at: -0.15, t: 1.2, word: "said" },
  ]);
});

test("a word a J cut says before its clip's picture is listed, and fixed, with an at below 0", async () => {
  // c2's sound starts 0.3 s before its picture, so "Jemini" (its middle at 0.7) is c2's.
  const { words, hand } = await captioned(undefined, [
    { op: "add", type: "clip", path: CLIP, from: 0, to: 1 },
    { op: "add", type: "clip", path: CLIP, from: 1, to: 2, lead: 0.3 },
    { op: "set", captions: { perCue: 3 } },
  ]);
  const jemini = (await words()).json.words[1];
  expect(jemini).toMatchObject({ clip: "c2", word: "Jemini" });
  expect(jemini?.at).toBeCloseTo(-0.3);
  const ok = await hand([{ op: "fix_word", clip: "c2", at: jemini?.at, word: "Gemini" }]);
  expect(ok).toEqual({ status: 200, json: {} });
  expect((await words()).json.words.map((w) => w.word)).toEqual(["Today", "Gemini", "ships."]);
});

test("while a word is being fixed, nothing else may change the video", async () => {
  // The engine's edit held until the test lets it go: a trim meanwhile would put another word at 0.7.
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  let asking = false;
  const e = engine();
  const ask: AskEngine = async (o) => {
    if (o.name === "edit") {
      asking = true;
      await held;
    }
    return e.ask(o);
  };
  const s = await setup({ first: CAPTIONED, ask });
  const to = (what: string, body: object) => s.call(`/api/threads/${s.thread}/${what}`, body);
  const fixing = s.hand([{ op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" }]);
  await until(() => asking);
  const busy = { status: 409, json: { error: "A word is being fixed. Try again once it's in." } };
  expect(await s.hand([{ op: "trim", id: "c1", from: 0.5 }])).toEqual(busy);
  expect(await s.hand([{ op: "fix_word", clip: "c1", at: 0.2, word: "Now" }])).toEqual(busy);
  expect(await to("send", { text: "Cut the pauses" })).toEqual(busy);
  expect(await to("back", { version: "x" })).toEqual(busy);
  expect(await to("keep", {})).toEqual(busy);
  expect(await to("delete", {})).toEqual(busy);
  release();
  expect(await fixing).toEqual({ status: 200, json: {} });
  const { project } = load(s.file);
  expect([project.clips[0]?.from, project.words?.map((w) => [w.at, w.word])]).toEqual([
    0,
    [[0.5, "Gemini"]],
  ]);
  // Once it's in, the video can be changed again.
  expect((await s.hand([{ op: "trim", id: "c1", from: 0.5 }])).status).toBe(200);
});

/** An engine that never answers. */
const STUCK = { command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] };

test("a fix the engine never answers is stopped, and the video can be changed again", async () => {
  const calls = engineCalls();
  const e = engine();
  const ask: AskEngine = (o) => (o.name === "edit" ? calls.ask({ ...o, engine: STUCK }) : e.ask(o));
  const s = await setup({ first: CAPTIONED, ask, fixLimitMs: 200 });
  try {
    expect(await s.hand([{ op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" }])).toEqual({
      status: 504,
      json: { error: "Fixing the word took too long, so it was stopped. Try again." },
    });
    expect((await s.hand([{ op: "trim", id: "c1", from: 0.5 }])).status).toBe(200);
  } finally {
    await calls.close();
  }
});

test("a fix stopped after the engine wrote it still tells the page to read the video again", async () => {
  const calls = engineCalls();
  const e = engine();
  // The engine writes the project, then never answers.
  const ask: AskEngine = async (o) => {
    const done = await e.ask(o);
    return o.name === "edit" ? calls.ask({ ...o, engine: STUCK }) : done;
  };
  const s = await setup({ first: CAPTIONED, ask, fixLimitMs: 200 });
  const told = () => s.got.filter((m) => m.type === "state").length;
  const before = told();
  // What the page reads the caption words again on: here the version doesn't change.
  const read = async () => {
    const v = await s.video();
    return { version: v.versions[0]?.id, fixes: v.timelines[0]?.fixes };
  };
  const was = await read();
  try {
    const r = await s.hand([{ op: "fix_word", clip: "c1", at: 0.7, word: "Gemini" }]);
    expect(r.status).toBe(504);
    expect(load(s.file).project.words?.map((w) => w.word)).toEqual(["Gemini"]);
    await until(() => told() > before);
    const now = await read();
    expect(now.version).toBe(was.version);
    expect(now.fixes).not.toBe(was.fixes);
  } finally {
    await calls.close();
  }
});

test("closing the workspace stops an engine call still on its way, and asks no more", async () => {
  const calls = engineCalls();
  const o = { engine: STUCK, dir: tmpdir(), name: "transcribe", args: {} };
  const ended = calls.ask(o).then(
    () => "answered",
    (e: Error) => e.message,
  );
  await calls.close();
  expect(await ended).toBe(ENDED);
  await expect(calls.ask(o)).rejects.toThrow(ENDED);
});
