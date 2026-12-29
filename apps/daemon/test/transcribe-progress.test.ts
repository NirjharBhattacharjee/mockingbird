import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type AsrResult, WhisperServerEngine } from "@mockingbird/asr";
import type { PcmAudio } from "@mockingbird/audio";
import { handle } from "../src/mcp/server.ts";
import type { Tool } from "../src/mcp/types.ts";
import { majority, samplePoints } from "../src/transcript/engines.ts";
import { languageNotes } from "../src/transcript/languages.ts";
import { hear, MAX_PIECE_S, pieces } from "../src/transcript/transcribe.ts";
import { sourceWords } from "../src/transcript/words.ts";

const RATE = 16_000;
const seg = (from: number, to: number) => ({ startSample: from * RATE, endSample: to * RATE });

/** `seconds` of loud noise, silent over each [from, to) in `quiet`. */
function noise(seconds: number, quiet: [number, number][] = []): PcmAudio {
  const samples = new Int16Array(seconds * RATE);
  let x = 1;
  for (let i = 0; i < samples.length; i++) {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    samples[i] = (x % 6000) - 3000;
  }
  for (const [from, to] of quiet) samples.fill(0, from * RATE, to * RATE);
  return { sampleRate: RATE, samples };
}

/** A tool that reports `steps` as progress out of 10, then answers "done". */
const stepper = (steps: number[]): Tool => ({
  name: "steps",
  description: "",
  inputSchema: {},
  run: async (_args, call) => {
    for (const s of steps) call?.progress(s, 10, `at ${s}`);
    return "done";
  },
});

const callSteps = async (meta?: object) => {
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const reply = await handle(
    {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "steps", arguments: {}, ...(meta && { _meta: meta }) },
    },
    [stepper([1, 1, 2, 0.5, 3])],
    [],
    (m) => sent.push(m as (typeof sent)[number]),
  );
  return { sent, reply };
};

test("a call with a progressToken gets progress notifications, each further on (#320)", async () => {
  const { sent, reply } = await callSteps({ progressToken: "tok" });
  expect(sent.map((m) => m.method)).toEqual(Array(3).fill("notifications/progress"));
  expect(sent.map((m) => m.params)).toEqual(
    [1, 2, 3].map((p) => ({
      progressToken: "tok",
      progress: p,
      total: 10,
      message: `at ${p}`,
    })),
  );
  expect(reply).toEqual({
    jsonrpc: "2.0",
    id: 7,
    result: { content: [{ type: "text", text: "done" }] },
  });
});

test("a call without a progressToken gets no notifications", async () => {
  const { sent } = await callSteps();
  expect(sent).toEqual([]);
  // A token of 0 is a token.
  expect((await callSteps({ progressToken: 0 })).sent).toHaveLength(3);
});

test("unbroken speech goes to Whisper in pieces of at most 5 minutes, cut where it's quiet", () => {
  // 12 minutes of sound with two short pauses, each in the 30 s before a 5-minute limit.
  const audio = noise(720, [
    [285, 285.3],
    [570, 570.3],
  ]);
  const out = pieces(seg(0, 720), audio, MAX_PIECE_S * RATE);
  expect(out).toHaveLength(3);
  for (const p of out) expect(p.endSample - p.startSample).toBeLessThanOrEqual(300 * RATE);
  // No gap and no overlap: each piece starts where the last ended.
  expect(out[0]?.startSample).toBe(0);
  expect(out.at(-1)?.endSample).toBe(720 * RATE);
  for (let i = 1; i < out.length; i++) expect(out[i]?.startSample).toBe(out[i - 1]?.endSample);
  // Each cut lands inside a pause.
  const cuts = out.slice(1).map((p) => p.startSample / RATE);
  expect(cuts[0]).toBeGreaterThanOrEqual(285);
  expect(cuts[0]).toBeLessThan(285.3);
  expect(cuts[1]).toBeGreaterThanOrEqual(570);
  expect(cuts[1]).toBeLessThan(570.3);
  // Speech under the limit is one piece.
  expect(pieces(seg(10, 40), audio, MAX_PIECE_S * RATE)).toEqual([seg(10, 40)]);
});

/** Engines whose VAD hears `speech` and whose Whisper answers with `languages` in turn. */
function fakeEngines(speech: [number, number][], languages: (string | Error)[]) {
  const heard: number[] = [];
  return {
    heard,
    engines: {
      detectSpeech: async () => speech.map(([from, to]) => seg(from, to)),
      asr: {
        model: "fake",
        health: async () => true,
        transcribe: async (a: PcmAudio): Promise<AsrResult> => {
          heard.push(a.samples.length / RATE);
          const next = languages.shift();
          if (next instanceof Error) throw next;
          const word = { word: " hi", startMs: 0, endMs: 300, probability: 1 };
          return { text: "hi", confidence: 1, words: [word], language: next };
        },
      },
    },
  };
}

test("each piece comes with the language Whisper heard in it, and where it ends", async () => {
  const { engines, heard } = fakeEngines(
    [
      [0, 20],
      [60, 400],
    ],
    ["english", "bengali", "bengali"],
  );
  const got = [];
  for await (const c of hear(noise(420), 0, engines)) got.push(c);
  expect(got.map((c) => [c.offsetMs, c.endMs, c.language])).toEqual([
    [0, 20_000, "en"],
    [60_000, expect.any(Number), "bn"],
    [expect.any(Number), 400_000, "bn"],
  ]);
  // The 340 s stretch went to Whisper as two requests, neither over 5 minutes.
  expect(heard.every((s) => s <= 300)).toBe(true);
  expect(heard).toHaveLength(3);
});

test("a piece Whisper fails on is named, with where to look", async () => {
  const { engines } = fakeEngines([[30, 50]], [new Error("whisper-server didn't answer")]);
  const run = async () => {
    for await (const _ of hear(noise(60), 60_000, engines));
  };
  await expect(run()).rejects.toThrow(
    "Couldn't transcribe 01:30-01:50: whisper-server didn't answer. `mockingbird doctor` checks whisper-server.",
  );
});

test("a speech engine that stopped is said, and one that's still there keeps its own words (#1357)", async () => {
  // The real client, against a server that drops the request, and is then gone or not.
  const run = async (stays: boolean) => {
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data) {
          if (data.toString("latin1").startsWith("GET /health"))
            return void socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok");
          if (!stays) server.stop(true);
          socket.terminate();
        },
      },
    });
    const asr = new WhisperServerEngine(`http://127.0.0.1:${server.port}`, "fake");
    const { engines } = fakeEngines([[0, 5]], []);
    try {
      for await (const _ of hear(noise(5), 0, { ...engines, asr }));
      return "";
    } catch (error) {
      return (error as Error).message;
    } finally {
      server.stop(true);
    }
  };
  const gone = await run(false);
  expect(gone).toStartWith("Couldn't transcribe 00:00-00:05: the speech engine stopped");
  expect(gone).toContain("ran short of memory");
  expect(gone).toContain("smaller speech model");
  const there = await run(true);
  expect(there).toStartWith("Couldn't transcribe 00:00-00:05: ");
  expect(there).not.toContain("memory");
  expect(there).toContain("`mockingbird doctor` checks whisper-server.");
});

test("on auto, every language heard is named with its minutes, and two give a caution", () => {
  const one = languageNotes({ language: "auto" }, new Map([["en", 600_000]]));
  expect(one).toEqual({ heard: "english 10 min" });
  const two = languageNotes(
    { language: "auto" },
    new Map([
      ["en", 1_260_000],
      ["bn", 2_400_000],
    ]),
  );
  expect(two.heard).toBe("bengali 40 min, english 21 min");
  expect(two.caution).toStartWith(
    "Caution: more than one language heard (bengali 40 min, english 21 min). Don't cut on this transcript",
  );
  expect(languageNotes({ language: "auto" }, new Map([["bn", 10_000]])).heard).toBe(
    "bengali <1 min",
  );
});

test("held detection listens at the start, middle and end, and goes with the most", () => {
  const speech = [seg(5, 100), seg(1000, 1010), seg(1900, 2000), seg(3500, 3600)];
  expect(samplePoints(speech, RATE).map(([a, b]) => [a / RATE, b / RATE])).toEqual([
    [5, 35],
    [1900, 1930],
    [3570, 3600],
  ]);
  // One long stretch is heard at its start, middle and end, not its start twice.
  expect(samplePoints([seg(0, 600)], RATE).map(([a, b]) => [a / RATE, b / RATE])).toEqual([
    [0, 30],
    [285, 315],
    [570, 600],
  ]);
  // One short stretch of speech is listened to once.
  expect(samplePoints([seg(0, 20)], RATE)).toEqual([[0, 20 * RATE]]);
  expect(samplePoints([], RATE)).toEqual([]);
  expect(majority(["bn", "en", "bn"])).toBe("bn");
  expect(majority(["en", "bn"])).toBe("en");
  expect(majority([])).toBeUndefined();
  expect(languageNotes({ language: "bn", samples: ["bn", "bn", "bn"] })).toEqual({});
  expect(languageNotes({ language: "bn", samples: ["bn", "en", "bn"] }).caution).toStartWith(
    "Caution: samples across the speech sounded like bengali, english, bengali, and all of it was heard as bengali.",
  );
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "project progress counts the seconds asked for, not the gap or padding heard with them",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-progress-"));
    const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
    try {
      const home = join(dir, "home");
      mkdirSync(home);
      const models = join(saved.home ?? join(homedir(), ".mockingbird"), "models");
      symlinkSync(models, join(home, "models"));
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      // Two sources, each heard as one stretch, 0.5 s to 3 s plus 2 s either
      // side; 1 s of each was asked for.
      const sources = new Map<string, { from: number; to: number }[]>();
      for (const name of ["a.wav", "b.wav"]) {
        const file = join(dir, name);
        copyFileSync(join(import.meta.dir, "../../../bench/fixtures/hello.wav"), file);
        sources.set(file, [
          { from: 0.5, to: 1 },
          { from: 2.5, to: 3 },
        ]);
      }
      const seen: [number, number][] = [];
      await sourceWords(
        sources,
        () => {},
        {},
        (d, t) => seen.push([d, t]),
      );
      seen.forEach(([d, t], i) => {
        expect(t).toBe(2);
        expect(d).toBeGreaterThanOrEqual(seen[i - 1]?.[0] ?? 0);
      });
      // Done only once the second source is heard, not after the first.
      expect(seen.findIndex(([d]) => d === 2)).toBe(seen.length - 1);
      expect(seen.some(([d]) => d === 1)).toBe(true);
    } finally {
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved.home;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      else process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
