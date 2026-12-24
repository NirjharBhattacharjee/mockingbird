import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { clipWords, spans } from "../src/transcript/clips.ts";
import { moreLine, transcribe } from "../src/transcript/transcribe.ts";

const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
const dir = mkdtempSync(join(tmpdir(), "mb-range-"));
const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
/** Each command the code under test started, as one line. */
let spawned: string[] = [];
const spawn = Bun.spawn;

/** A 12 s file with hello.wav at 4 s, as AAC, so every read of it goes through ffmpeg. */
const long = join(dir, "long.m4a");

afterAll(() => {
  for (const [key, value] of [
    ["MOCKINGBIRD_HOME", saved.home],
    ["MOCKINGBIRD_ASR_MODEL", saved.model],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  Bun.spawn = spawn;
  rmSync(dir, { recursive: true, force: true });
});

describe("the words call's closing line (#501)", () => {
  test("keeps the `to` the call was given, so the next call stays inside it", () => {
    expect(moreLine(61.5, 120)).toContain("`from`: 61.5 and `to`: 120 for the rest.");
    expect(moreLine(61.5)).toEndWith("Call again with `from`: 61.5 for the rest.");
  });
});

// Everything below needs ffmpeg on PATH to make the fixture and to decode it.
describe.skipIf(!Bun.which("ffmpeg"))("ranges through ffmpeg (needs ffmpeg)", () => {
  beforeAll(() => {
    // Note each command, then run it.
    // @ts-expect-error a spy: same arguments in, same process out
    Bun.spawn = (cmd: string[], ...rest: unknown[]) => {
      spawned.push(cmd.join(" "));
      return (spawn as (...a: unknown[]) => unknown)(cmd, ...rest);
    };
    const made = Bun.spawnSync(
      [
        ...["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono"],
        ...[
          "-i",
          hello,
          "-filter_complex",
          "[1:a]aresample=16000,adelay=4000[a];[0:a][a]amix=inputs=2:duration=first:normalize=0",
        ],
        ...["-t", "12", "-c:a", "aac", long],
      ],
      { stderr: "pipe" },
    );
    expect(made.stderr.toString()).toBe("");
  });

  describe("transcribe decodes only the stretch it was asked for (#332)", () => {
    test("a range reaches ffmpeg as -ss and -to, never the whole file", async () => {
      // No models in this home: the call stops once the audio is read.
      process.env.MOCKINGBIRD_HOME = join(dir, "empty");
      spawned = [];
      await expect(transcribe(long, () => {}, { from: 4, to: 9 })).rejects.toThrow(/models/);
      const decodes = spawned.filter((c) => c.startsWith("ffmpeg"));
      expect(decodes).toHaveLength(1);
      expect(decodes[0]).toMatch(/-ss 4 -to 9 -i /);
    });

    test("a range past the end says how long the file is", async () => {
      process.env.MOCKINGBIRD_HOME = join(dir, "empty");
      await expect(transcribe(long, () => {}, { from: 50 })).rejects.toThrow(/long\.m4a is 12s/);
      await expect(transcribe(long, () => {}, { from: 9, to: 5 })).rejects.toThrow(/9s to 5s/);
    });
  });

  describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("clipWords (integration)", () => {
    test("each source is probed once and only its stretches are decoded (#332)", async () => {
      // The real models, but a home of its own, so the user's data.db is never opened.
      const home = join(dir, "home");
      mkdirSync(home);
      symlinkSync(
        join(saved.home ?? join(homedir(), ".mockingbird"), "models"),
        join(home, "models"),
      );
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      spawned = [];
      const clips = [
        { from: 4, to: 8 },
        { from: 9, to: 11 },
        { from: 0, to: 1 },
      ];
      const words = await clipWords(long, clips, () => {});
      expect(words[0]?.length).toBeGreaterThan(3);
      const probes = spawned.filter((c) => c.startsWith("ffprobe"));
      // For what it is, and for where its sound starts (#879): neither again for each stretch.
      expect(probes.length).toBeGreaterThan(0);
      expect(new Set(probes).size).toBe(probes.length);
      const decodes = spawned.filter((c) => c.startsWith("ffmpeg"));
      expect(decodes.length).toBeGreaterThan(0);
      for (const d of decodes) expect(d).toMatch(/-to \d/);
    }, 120_000);
  });
});

test("clips whose padded stretches overlap are transcribed as one stretch", () => {
  expect(
    spans([
      { from: 30, to: 31 },
      { from: 1, to: 3 },
      { from: 4, to: 6 },
      // Used twice in the edit, heard once.
      { from: 4, to: 6 },
      { from: 12, to: 13 },
    ]),
  ).toEqual([
    { from: 0, to: 8 },
    { from: 10, to: 15 },
    { from: 28, to: 33 },
  ]);
});
