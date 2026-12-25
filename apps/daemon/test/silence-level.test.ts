import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { check } from "@mockingbird/timeline";
import { checkChoice } from "../src/runtime.ts";
import { choiceOf, pathChoiceOf } from "../src/transcript/transcribe.ts";
import { heardFile, silences } from "../src/transcript/words.ts";

const project = (transcription: unknown) => ({
  version: 1,
  transcription,
  clips: [],
  texts: [],
  inserts: [],
  audio: [],
});

test("a project keeps a silence level for its words, from -90 to -10 dB (#351)", () => {
  expect(check(project({ silence: -50 })).transcription).toEqual({ silence: -50 });
  expect(() => check(project({ silence: -5 }))).toThrow("transcription.silence");
  expect(() => checkChoice({ silence: -100 })).toThrow("silence takes a level in dB");
  expect(() => checkChoice({ silence: -50 })).not.toThrow();
});

test("the default silence level isn't in the word cache's file names (#351)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-silence-"));
  const source = join(dir, "a.wav");
  writeFileSync(source, "x");
  const { size, mtimeMs } = statSync(source);
  const kept = createHash("sha256")
    .update(JSON.stringify([5, source, size, mtimeMs, resolve("m.bin"), "en"]))
    .digest("hex")
    .slice(0, 32);
  expect(heardFile(source, "m.bin", "en")).toEndWith(`${kept}.json`);
  expect(heardFile(source, "m.bin", "en", -50)).not.toEndWith(`${kept}.json`);
  // Giving the default level explicitly is the same words, so the same file.
  expect(heardFile(source, "m.bin", "en", -35)).toEndWith(`${kept}.json`);
  // One whose clock starts again is heard again: its words were at the wrong times (#1170).
  expect(heardFile(source, "m.bin", "en", undefined, true)).not.toEndWith(`${kept}.json`);
});

test("a null silence is no silence, and a path call refuses a level it can't keep", () => {
  expect(choiceOf({ silence: null })).toEqual({});
  expect(choiceOf({ silence: -50 })).toEqual({ silence: -50 });
  expect(pathChoiceOf({ silence: null, language: "en" })).toEqual({ language: "en" });
  expect(() => pathChoiceOf({ silence: -50 })).toThrow("`silence` goes with a `project`");
});

describe.skipIf(!Bun.which("ffmpeg"))("silences (needs ffmpeg)", () => {
  test("a tone at -40 dBFS is a pause at the default level, not at -45 (#351)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-silence-"));
    const wav = join(dir, "quiet.wav");
    Bun.spawnSync([
      ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "aevalsrc=0.01*sin(2*PI*440*t):d=1:s=48000", wav],
    ]);
    expect(await silences(wav, { from: 0, to: 1 })).toEqual([{ from: 0, to: 1 }]);
    expect(await silences(wav, { from: 0, to: 1 }, -45)).toEqual([]);
  });
});
