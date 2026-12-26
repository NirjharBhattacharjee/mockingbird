import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { mcpTools } from "../src/mcp/tools.ts";
import { mixGraph } from "../src/render/mix.ts";
import { sourceWords } from "../src/transcript/words.ts";

test("a motion script's sounds mix over the video's own, from input 1, cut to its length", () => {
  const ducking = { threshold: 0.1, ratio: 4, attack: 20, release: 300 }; // render's own (#345)
  expect([
    "[0:a]anull[speech]",
    ...mixGraph([{ at: 1, volume: 1, loop: false, duck: true, ducking }], {
      speech: true,
      length: 4,
      first: 1,
    }),
  ]).toEqual([
    "[0:a]anull[speech]",
    "[speech]asplit=2[voice][key0]",
    `[1:a:0]asplit[o0][f0];[o0]atrim=end=0[n0];[f0]${onClock("m0")}[t0];[n0][t0]concat=n=2:v=0:a=1,adelay=1000:all=1,volume=1[s0]`,
    "[s0][key0]sidechaincompress=threshold=0.1:ratio=4:attack=20:release=300[m0]",
    "[voice][m0]amix=inputs=2:duration=longest:normalize=0,atrim=duration=4[a]",
  ]);
  // A quiet recording is raised before the duck keys on it (#212).
  expect(
    mixGraph([{ at: 0, volume: 0.15, loop: true, duck: true }], {
      speech: true,
      length: 4,
      first: 1,
      gain: 17.2,
    }).slice(0, 2),
  ).toEqual(["[speech]volume=17.20dB[lifted]", "[lifted]asplit=2[voice][key0]"]);
  // Nothing mixed under it: the speech is left for `level`.
  expect(mixGraph([], { speech: true, length: 4, first: 1, gain: 17.2 })).toEqual([
    "[speech]atrim=duration=4[a]",
  ]);
  // No sound at all: nothing to mix.
  expect(mixGraph([], { speech: false, length: 4, first: 1 })).toEqual([]);
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("tools (integration)", () => {
  test("text-based editing: a project's transcript, then cut_words, with the words heard once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-words-"));
    const saved = {
      home: process.env.MOCKINGBIRD_HOME,
      model: process.env.MOCKINGBIRD_ASR_MODEL,
      server: process.env.MOCKINGBIRD_WHISPER_SERVER,
    };
    try {
      // The real models in a home of its own, so the user's data.db and cache are never touched.
      const home = join(dir, "home");
      mkdirSync(home);
      symlinkSync(
        join(saved.home ?? join(homedir(), ".mockingbird"), "models"),
        join(home, "models"),
      );
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30"],
        ...["-i", hello, "-shortest", "-pix_fmt", "yuv420p", join(dir, "hello.mp4")],
      ]);
      const tools = mcpTools(
        async () => ({}),
        () => {},
      );
      const tool = (name: string) =>
        tools.find((t) => t.name === name) as {
          run: (a: Record<string, unknown>) => Promise<string>;
        };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "hello.mp4", from: 0, to: 5 }],
      });
      const said = await tool("transcribe").run({ project });
      expect(said.toLowerCase()).toContain("hello world");
      expect(readdirSync(join(home, "cache", "words"))).toHaveLength(1);
      // Heard already: with no whisper-server that can start, a call that heard
      // the source again would fail, so this passes only from the cache.
      process.env.MOCKINGBIRD_WHISPER_SERVER = join(dir, "no-whisper-server");
      const outline = await tool("edit").run({
        project,
        ops: [{ op: "cut_words", text: "hello world" }],
      });
      expect(outline).toMatch(/cut "hello world,?" \(2 words/);
      expect((await tool("transcribe").run({ project })).toLowerCase()).not.toContain(
        "hello world",
      );
    } finally {
      process.env.MOCKINGBIRD_HOME = saved.home;
      process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      if (saved.server === undefined) delete process.env.MOCKINGBIRD_WHISPER_SERVER;
      else process.env.MOCKINGBIRD_WHISPER_SERVER = saved.server;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  test("two calls filling one word cache keep both, and transcribe keeps a project's model (#235)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-words-"));
    const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
    try {
      const home = join(dir, "home");
      mkdirSync(home);
      symlinkSync(
        join(saved.home ?? join(homedir(), ".mockingbird"), "models"),
        join(home, "models"),
      );
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      const hello = join(dir, "hello.wav");
      copyFileSync(join(import.meta.dir, "../../../bench/fixtures/hello.wav"), hello);
      // Two stretches of one source at once: the second waits, then hears only its own.
      const ask = (from: number, to: number) =>
        sourceWords(new Map([[hello, [{ from, to }]]]), () => {});
      await Promise.all([ask(0, 1.5), ask(3, 4.5)]);
      const [cached] = readdirSync(join(home, "cache", "words"));
      const heard = JSON.parse(readFileSync(join(home, "cache", "words", String(cached)), "utf8"));
      expect(heard.covered).toEqual([
        { from: 0, to: 1.5 },
        { from: 3, to: 4.5 },
      ]);

      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "hello.wav", from: 0, to: 4.5 }],
      });
      await expect(tool("transcribe").run({ project, model: "../data.db" })).rejects.toThrow(
        "model takes a file name",
      );
      expect(JSON.parse(readFileSync(project, "utf8"))).not.toHaveProperty("transcription");
      const said = await tool("transcribe").run({
        project,
        model: "ggml-base.en.bin",
        language: "en",
      });
      expect(said.toLowerCase()).toContain("hello world");
      expect(JSON.parse(readFileSync(project, "utf8")).transcription).toEqual({
        model: "ggml-base.en.bin",
        language: "en",
      });
    } finally {
      process.env.MOCKINGBIRD_HOME = saved.home;
      process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  test("captions for a project are timed to its cut, at its clips' speed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-pcap-"));
    const saved = { home: process.env.MOCKINGBIRD_HOME, model: process.env.MOCKINGBIRD_ASR_MODEL };
    try {
      const home = join(dir, "home");
      mkdirSync(home);
      symlinkSync(
        join(saved.home ?? join(homedir(), ".mockingbird"), "models"),
        join(home, "models"),
      );
      process.env.MOCKINGBIRD_HOME = home;
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
      const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30"],
        ...["-i", hello, "-shortest", "-pix_fmt", "yuv420p", join(dir, "hello.mp4")],
      ]);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      const end = (srt: string) =>
        Math.max(
          ...[...srt.matchAll(/(\d\d):(\d\d):(\d\d),(\d\d\d) -->/g)].map(
            ([, h, m, sec, ms]) =>
              Number(h) * 3600 + Number(m) * 60 + Number(sec) + Number(ms) / 1000,
          ),
        );
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "hello.mp4", from: 0, to: 5 }],
      });
      const normal = await tool("captions").run({ project, lit: false });
      expect(normal.toLowerCase()).toContain("hello");
      await tool("edit").run({ project, ops: [{ op: "set", id: "c1", speed: 2 }] });
      const fast = await tool("captions").run({ project, lit: false });
      // The last cue starts at half the time: its words are said twice as fast.
      // (Its end isn't halved: a cue holds 0.2 s of finished video after its last word.)
      expect(end(fast)).toBeCloseTo(end(normal) / 2, 1);
    } finally {
      process.env.MOCKINGBIRD_HOME = saved.home;
      process.env.MOCKINGBIRD_ASR_MODEL = saved.model;
      if (saved.home === undefined) delete process.env.MOCKINGBIRD_HOME;
      if (saved.model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  test("scenes finds each cut to within a frame, timed in the file even after a seek", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-scenes-"));
    try {
      const file = join(dir, "cuts.mp4");
      // Three shots of 2 s at 30 fps: cuts at 2 s and 4 s.
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=320x240:rate=30:d=2",
        ],
        ...["-f", "lavfi", "-i", "smptebars=size=320x240:rate=30:d=2"],
        ...["-f", "lavfi", "-i", "color=c=red:size=320x240:rate=30:d=2"],
        ...["-filter_complex", "[0][1][2]concat=n=3:v=1:a=0", "-pix_fmt", "yuv420p", file],
      ]);
      const tool = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "scenes");
      const all = (await tool?.run({ path: file })) ?? "";
      expect(all).toContain(": 2 cuts from 00:00.00 to 00:06.00, 20.0 a minute, 2.0 s a shot");
      expect(all).toMatch(/\[00:02\.0\d\] \d/);
      expect(all).toMatch(/\[00:04\.0\d\] \d/);
      const later = (await tool?.run({ path: file, from: 3 })) ?? "";
      expect(later).toContain(": 1 cut from 00:03.00 to 00:06.00");
      expect(later).toMatch(/\[00:04\.0\d\]/);
      // A cut on the first frame looked at counts (#226).
      const onCut = (await tool?.run({ path: file, from: 2, to: 3 })) ?? "";
      expect(onCut).toContain(": 1 cut from 00:02.00 to 00:03.00");
      // Matroska written to a pipe doesn't say its length: it's where its last packet ends (#883).
      const raw = join(dir, "cuts.mkv");
      const piped = Bun.spawnSync([
        "ffmpeg",
        "-loglevel",
        "error",
        "-i",
        file,
        "-c",
        "copy",
        "-f",
        "matroska",
        "-",
      ]);
      writeFileSync(raw, piped.stdout);
      const unsaid = (await tool?.run({ path: raw })) ?? "";
      expect(unsaid).toContain(": 2 cuts from 00:00.00 to 00:06.00, 20.0 a minute, 2.0 s a shot");
      // A bare H.264 stream has no times to tell it by: the range asked for is scanned, or to the end.
      const bare = join(dir, "cuts.h264");
      Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-i", file, "-c", "copy", bare]);
      const unknown = (await tool?.run({ path: bare, to: 3 })) ?? "";
      expect(unknown).toContain(": 1 cut from 00:00.00 to 00:03.00");
      const toEnd = (await tool?.run({ path: bare })) ?? "";
      expect(toEnd).toContain(": 2 cuts from 00:00.00 to the end (its length is unknown)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
