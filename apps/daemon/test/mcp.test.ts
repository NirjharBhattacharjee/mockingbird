import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { CLIPS_PER_PASS, pieces, segments } from "../src/mcp.ts";
import { mixGraph } from "../src/render/mix.ts";
import { mockingbirdHome } from "../src/runtime.ts";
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
    "[1:a]adelay=1000:all=1,volume=1[s0]",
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

describe("pieces", () => {
  const keys = () => [0, 60, 120, 180];
  const all = () => true;
  const parts = (clips: { from: number; to: number }[], can = all) =>
    pieces(clips, 30, keys, can).map(({ a, b, copy }) => [a, b, copy]);

  test("copies the whole groups inside a clip and encodes the frames either side", () => {
    expect(parts([{ from: 1, to: 5 }])).toEqual([
      [30, 60, false],
      [60, 120, true],
      [120, 150, false],
    ]);
  });

  test("a clip on keyframes is copied whole", () => {
    expect(parts([{ from: 2, to: 6 }])).toEqual([[60, 180, true]]);
  });

  test("a clip with no whole group inside, or that can't be copied, is encoded", () => {
    expect(parts([{ from: 2.1, to: 3.9 }])).toEqual([[63, 117, false]]);
    expect(parts([{ from: 1, to: 5 }], () => false)).toEqual([[30, 150, false]]);
  });

  test("clips are cut to whole frames", () => {
    expect(parts([{ from: 1.99, to: 4.01 }])).toEqual([[60, 120, true]]);
  });
});

describe("segments", () => {
  // Twelve 4 s clips: a segment may end once it's 10 s long, so every third clip.
  const clips = Array.from({ length: 12 }, (_, i) => ({ from: i * 4, to: i * 4 + 4 }));

  test("ends a segment at the first clip edge 10 s in", () => {
    expect(segments(clips, [])).toEqual([
      [0, 3],
      [3, 6],
      [6, 9],
      [9, 12],
    ]);
  });

  test("never where a transition joins two clips or an insert plays across", () => {
    const faded = clips.map((c, i) =>
      i === 3 ? { ...c, transition: { type: "fade", duration: 0.5 } } : c,
    );
    expect(segments(faded, [])[0]).toEqual([0, 4]);
    expect(segments(clips, [{ from: 11, to: 13 }])[0]).toEqual([0, 4]);
    // A J cut on clip 3 (its sound starts 0.5 s early) keeps that edge in one segment.
    const jcut = clips.map((c, i) =>
      i === 3 ? { ...c, sound: { from: c.from - 0.5, to: c.to } } : c,
    );
    expect(segments(jcut, [])[0]).toEqual([0, 4]);
    // An insert that ends on the edge doesn't cross it.
    expect(segments(clips, [{ from: 10, to: 12 }])[0]).toEqual([0, 3]);
  });

  test("a segment holds at most CLIPS_PER_PASS clips", () => {
    const short = Array.from({ length: CLIPS_PER_PASS + 5 }, (_, i) => ({
      from: i * 0.05,
      to: i * 0.05 + 0.05,
    }));
    expect(segments(short, [])[0]).toEqual([0, CLIPS_PER_PASS]);
  });
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("render (integration)", () => {
  const run = (args: Record<string, unknown>) => {
    const tool = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render");
    if (!tool) throw new Error("no render tool");
    return tool.run(args);
  };
  const seconds = (file: string) =>
    Number(
      Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-show_entries", "format=duration"],
        ...["-of", "csv=p=0", file],
      ]).stdout.toString(),
    );

  // Needs MODNet: `mockingbird models pull modnet`.
  const modnet = join(mockingbirdHome(), "models", "modnet.onnx");
  test.skipIf(!existsSync(modnet))(
    "a subject mask is made once and reused by the next render (#260)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-subject-"));
      const home = process.env.MOCKINGBIRD_HOME;
      try {
        // A home of its own, so nothing lands in the real cache; the model is copied in (a link needs rights Windows may not give).
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        mkdirSync(join(dir, "home", "models"), { recursive: true });
        copyFileSync(modnet, join(dir, "home", "models", "modnet.onnx"));
        const src = join(dir, "talk.mp4");
        Bun.spawnSync([
          ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
          ...["-i", "testsrc2=size=320x180:rate=10:duration=2", src],
        ]);
        const blur = { name: "blur", radius: 8, mask: { shape: "subject", invert: true } };
        const masks = () => readdirSync(join(dir, "home", "cache", "masks"));
        // Only a clip's effects take one, and that's said before any mask is made.
        await expect(
          run({
            path: src,
            clips: [{ from: 0, to: 1 }],
            adjust: [{ from: 0, to: 1, effects: [blur] }],
          }),
        ).rejects.toThrow("goes on a clip's effects");
        expect(existsSync(join(dir, "home", "cache", "masks"))).toBe(false);
        await run({ path: src, clips: [{ from: 0.5, to: 1.7, effects: [blur] }] });
        expect(seconds(join(dir, "talk-short-1.mp4"))).toBeCloseTo(1.2, 1);
        expect(masks()).toHaveLength(1);
        const made = statSync(join(dir, "home", "cache", "masks", masks()[0] as string)).mtimeMs;
        await run({ path: src, clips: [{ from: 0.5, to: 1.7, effects: [blur] }] });
        expect(masks()).toHaveLength(1);
        expect(statSync(join(dir, "home", "cache", "masks", masks()[0] as string)).mtimeMs).toBe(
          made,
        );
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  // Needs the pinned Chrome (or MOCKINGBIRD_CHROME), which generates the bed.
  test.skipIf(!findChrome())(
    "a project's generated bed is made once and kept, and its sound renders alone (#170)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-bed-"));
      const home = process.env.MOCKINGBIRD_HOME;
      const chrome = process.env.MOCKINGBIRD_CHROME;
      try {
        // The Chrome found in the real home, which the empty one below doesn't have.
        process.env.MOCKINGBIRD_CHROME = findChrome();
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const talk = join(dir, "talk.mp4");
        Bun.spawnSync([
          ...[
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x240:rate=30:d=4",
          ],
          ...["-f", "lavfi", "-i", "sine=frequency=220:duration=4", "-pix_fmt", "yuv420p", talk],
        ]);
        const project = join(dir, "edit.json");
        const generator = join(import.meta.dir, "../../../plugin/skills/music/generators/lofi.js");
        const edit = mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === "edit");
        await edit?.run({
          project,
          ops: [
            { op: "add", type: "clip", path: talk, from: 0, to: 4 },
            { op: "add", type: "audio", generator: { generator, tempo: 90 }, volume: 0.2 },
          ],
        });
        const sound = String(await run({ project, sound: true }));
        expect(sound).toContain("edit-sound-1.m4a");
        const streams = Bun.spawnSync([
          ...["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0"],
          join(dir, "edit-sound-1.m4a"),
        ]).stdout.toString();
        expect(streams.trim()).toBe("audio");
        const beds = join(dir, "home", "cache", "music");
        expect(readdirSync(beds)).toHaveLength(1);
        await run({ project });
        expect(readdirSync(beds)).toHaveLength(1);
        expect(seconds(join(dir, "edit-render-1.mp4"))).toBeCloseTo(4, 1);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
        else process.env.MOCKINGBIRD_CHROME = chrome;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  test.skipIf(!findChrome())(
    "an overlay page is laid over its clip with its transparency (#163)",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-overlay-"));
      const home = process.env.MOCKINGBIRD_HOME;
      const chrome = process.env.MOCKINGBIRD_CHROME;
      try {
        // The Chrome found in the real home, which the empty one below doesn't have.
        process.env.MOCKINGBIRD_CHROME = findChrome();
        process.env.MOCKINGBIRD_HOME = join(dir, "home");
        const talk = join(dir, "talk.mp4");
        // Solid blue under a page that paints only its top half red.
        Bun.spawnSync([
          ...[
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=320x240:r=30:d=3",
          ],
          ...["-pix_fmt", "yuv420p", talk],
        ]);
        const page = join(dir, "card.html");
        writeFileSync(
          page,
          // Imports the kit the way the templates do: render fills in "KIT", as motion does.
          '<body style="margin:0"><div id="card" style="position:fixed;left:0;top:0;width:100%;height:50%"></div><script type="module">import { THEMES } from "KIT"; if (THEMES) document.getElementById("card").style.background = "red";</script></body>',
        );
        const project = join(dir, "edit.json");
        await mcpTools(
          async () => ({}),
          () => {},
        )
          .find((t) => t.name === "edit")
          ?.run({
            project,
            ops: [
              { op: "add", type: "clip", path: talk, from: 0, to: 3 },
              { op: "add", type: "overlay", page, clip: "c1", from: 1, to: 2 },
              // A project with graphics renders once the look is settled (#264).
              { op: "set", look: { skipped: true } },
            ],
          });
        await run({ project });
        const pixel = (t: number, y: number) => [
          ...Bun.spawnSync([
            ...[
              "ffmpeg",
              "-loglevel",
              "error",
              "-ss",
              String(t),
              "-i",
              join(dir, "edit-render-1.mp4"),
            ],
            ...[
              "-frames:v",
              "1",
              "-vf",
              `format=rgb24,crop=1:1:160:${y}`,
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "-",
            ],
          ]).stdout,
        ];
        const red = (rgb: number[]) => (rgb[0] ?? 0) > 200 && (rgb[2] ?? 255) < 60;
        const blue = (rgb: number[]) => (rgb[2] ?? 0) > 200 && (rgb[0] ?? 255) < 60;
        expect(red(pixel(1.5, 40))).toBe(true);
        expect(blue(pixel(1.5, 200))).toBe(true);
        expect(blue(pixel(0.5, 40))).toBe(true);
        expect(blue(pixel(2.5, 40))).toBe(true);
      } finally {
        if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
        else process.env.MOCKINGBIRD_HOME = home;
        if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
        else process.env.MOCKINGBIRD_CHROME = chrome;
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  test("a quiet recording comes out at -14 LUFS, its peaks under -1.5 dBTP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      const source = join(dir, "quiet.mp4");
      // Quiet with loud peaks, like #127's recording of someone talking
      // (-25.8 LUFS, peaks at -0.1 dBTP): a tone pulsing on and off at about
      // -24 LUFS, and a 5 ms click every 2 s that peaks near 0 dBFS. One pass
      // of loudnorm falls short on this.
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=320x240:rate=30:duration=20",
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=220:duration=20,volume='gt(sin(2*PI*t*1.5),0)':eval=frame",
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=880:duration=20,volume='7*lt(mod(t,2),0.005)':eval=frame",
        ],
        ...["-filter_complex", "[1][2]amix=inputs=2:normalize=0[a]", "-map", "0:v", "-map", "[a]"],
        ...["-pix_fmt", "yuv420p", source],
      ]);
      const out = join(dir, "out.mp4");
      await run({ path: source, clips: [{ from: 0, to: 20 }], out });
      const meter = Bun.spawnSync([
        ...["ffmpeg", "-nostdin", "-nostats", "-i", out, "-map", "0:a"],
        ...["-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"],
      ]).stderr.toString();
      const integrated = Number(meter.match(/^\s*I:\s+(-?[\d.]+) LUFS/m)?.[1]);
      const peak = Number(meter.match(/^\s*Peak:\s+(-?[\d.]+) dBFS/m)?.[1]);
      expect(Math.abs(integrated - -14)).toBeLessThanOrEqual(0.5);
      expect(peak).toBeLessThanOrEqual(-1.5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("stretches already in the output's codec are copied frame for frame, and the edges encoded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      const source = join(dir, "source.mp4");
      // A keyframe every second, with B-frames, as a camera or OBS records.
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=320x240:rate=30:duration=14",
        ],
        ...["-f", "lavfi", "-i", "sine=frequency=440:duration=14"],
        ...["-c:v", "libx264", "-g", "30", "-bf", "2", "-pix_fmt", "yuv420p", source],
      ]);
      const out = join(dir, "out.mp4");
      await run({
        path: source,
        clips: [
          { from: 1.2, to: 4.7 },
          { from: 6.1, to: 9, zoom: 1.5 },
          { from: 10.05, to: 13.3 },
        ],
        out,
      });
      const hashes = (args: string[]) =>
        Bun.spawnSync(["ffmpeg", "-v", "error", ...args, "-an", "-f", "framemd5", "-"])
          .stdout.toString()
          .split("\n")
          .filter((l) => l && !l.startsWith("#"))
          .map((l) => l.split(",").at(-1)?.trim());
      const made = hashes(["-i", out]);
      // 105 + 87 + 97 frames, each clip cut to whole frames (10.05 s is frame 302).
      expect(made.length).toBe(289);
      // The first clip's keyframes at 2 s and 4 s: frames 24 to 84 of the output are the source's, untouched.
      expect(made.slice(24, 84)).toEqual(hashes(["-ss", "2", "-i", source, "-frames:v", "60"]));
      // The output decodes with no errors, where the encoded and copied pieces meet too.
      const decode = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", out, "-f", "null", "-"]);
      expect(decode.stderr.toString()).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("more clips than one pass opens are rendered in batches and joined", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      const source = join(dir, "source.mp4");
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=320x240:rate=30:duration=4",
        ],
        ...["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-pix_fmt", "yuv420p", source],
      ]);
      // Tenths of a second, round and round the 4-second source.
      const clips = Array.from({ length: CLIPS_PER_PASS + 1 }, (_, i) => ({
        from: (i % 30) * 0.1,
        to: (i % 30) * 0.1 + 0.1,
      }));
      const out = join(dir, "out.mp4");
      expect(await run({ path: source, clips, out })).toStartWith(out);
      expect(seconds(out)).toBeCloseTo(10.1, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("a project joins a wide clip and a silent tall one into its size, with what's on them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-project-"));
    try {
      const make = (file: string, input: string[]) =>
        Bun.spawnSync(["ffmpeg", "-loglevel", "error", ...input, "-pix_fmt", "yuv420p", file]);
      make(join(dir, "wide.mp4"), [
        ...["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:duration=4"],
        ...["-f", "lavfi", "-i", "sine=frequency=440:duration=4"],
      ]);
      make(join(dir, "tall.mp4"), ["-f", "lavfi", "-i", "testsrc=size=240x320:rate=25:duration=4"]);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      const outline = await tool("edit").run({
        project,
        ops: [
          { op: "set", size: "360x640", fps: 30 },
          { op: "add", type: "clip", path: "wide.mp4", from: 0.5, to: 2.5 },
          { op: "add", type: "clip", path: "tall.mp4", from: 1, to: 3 },
          { op: "add", type: "text", text: "on the *tall* one", clip: "c2", from: 0, to: 1 },
          { op: "set", look: { skipped: true } },
        ],
      });
      expect(outline).toContain("c2  0:02.00-0:04.00  tall.mp4 1-3");
      const made = await tool("render").run({ project });
      const out = join(dir, "edit-render-1.mp4");
      expect(made).toStartWith(out);
      const streams = Bun.spawnSync([
        ...[
          "ffprobe",
          "-v",
          "error",
          "-show_entries",
          "stream=codec_type,width,height,r_frame_rate",
        ],
        ...["-of", "csv=p=0", out],
      ]).stdout.toString();
      expect(streams).toContain("video,360,640,30/1");
      expect(streams).toContain("audio");
      expect(seconds(out)).toBeCloseTo(4, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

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

  test("a project with speed, a transition and a push renders to the length they add up to", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-moves-"));
    try {
      const make = (file: string, input: string[]) =>
        Bun.spawnSync(["ffmpeg", "-loglevel", "error", ...input, "-pix_fmt", "yuv420p", file]);
      make(join(dir, "a.mp4"), [
        ...["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=6"],
        ...["-f", "lavfi", "-i", "sine=frequency=440:duration=6"],
      ]);
      make(join(dir, "b.mp4"), [
        ...["-f", "lavfi", "-i", "smptebars=size=640x360:rate=25:duration=6"],
        ...["-f", "lavfi", "-i", "sine=frequency=660:duration=6"],
      ]);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [
          { op: "set", size: "640x360", fps: 30 },
          { op: "add", type: "clip", path: "a.mp4", from: 0, to: 3, moves: [{ at: 3, zoom: 1.5 }] },
          {
            op: "add",
            type: "clip",
            path: "b.mp4",
            from: 0,
            to: 4,
            speed: 2,
            transition: { type: "dissolve", duration: 0.5 },
          },
        ],
      });
      await tool("render").run({ project });
      const out = join(dir, "edit-render-1.mp4");
      const streams = Bun.spawnSync([
        ...["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height,duration"],
        ...["-of", "csv=p=0", out],
      ]).stdout.toString();
      // 3 s + 4 s at 2x - 0.5 s of transition = 4.5 s, picture and sound alike.
      expect(seconds(out)).toBeCloseTo(4.5, 1);
      expect(streams).toContain("video,640,360");
      for (const line of streams.trim().split("\n")) {
        expect(Number(line.split(",").at(-1))).toBeCloseTo(4.5, 1);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("a J cut's sound plays before its picture, and an L cut's after", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-jcut-"));
    try {
      const make = (file: string, picture: string, hz: number) =>
        Bun.spawnSync([
          ...[
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            `${picture}=size=320x240:rate=30:duration=6`,
          ],
          ...["-f", "lavfi", "-i", `sine=frequency=${hz}:duration=6`, "-pix_fmt", "yuv420p", file],
        ]);
      make(join(dir, "low.mp4"), "testsrc2", 440);
      make(join(dir, "high.mp4"), "smptebars", 1760);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      // low 0-2, high 2-4 with a J cut of 0.5 s, low again 4-6 with an L cut of 0.5 s.
      await tool("edit").run({
        project,
        ops: [
          { op: "set", fps: 30 },
          { op: "add", type: "clip", path: "low.mp4", from: 1, to: 3 },
          { op: "add", type: "clip", path: "high.mp4", from: 1, to: 3, lead: 0.5 },
          { op: "add", type: "clip", path: "low.mp4", from: 3, to: 5, lead: -0.5 },
        ],
      });
      await tool("render").run({ project });
      const out = join(dir, "edit-render-1.mp4");
      // How loud the high tone is over a stretch: under -40 dB, it isn't playing.
      const high = (at: number) => {
        const said = Bun.spawnSync([
          ...["ffmpeg", "-nostats", "-ss", String(at), "-t", "0.2", "-i", out],
          ...[
            "-af",
            "highpass=f=1200,highpass=f=1200,astats=measure_overall=RMS_level",
            "-f",
            "null",
            "-",
          ],
        ]).stderr.toString();
        return Number(
          said
            .match(/RMS level dB: (-?[\d.inf]+)/g)
            ?.at(-1)
            ?.split(": ")[1],
        );
      };
      expect(seconds(out)).toBeCloseTo(6, 1);
      expect(high(1.0)).toBeLessThan(-40);
      // The high clip's picture starts at 2 s; its sound at 1.5 s.
      expect(high(1.65)).toBeGreaterThan(-30);
      expect(high(3.0)).toBeGreaterThan(-30);
      // Its sound carries on 0.5 s over the next clip's picture, then stops.
      expect(high(4.2)).toBeGreaterThan(-30);
      expect(high(4.8)).toBeLessThan(-40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("a draft is half the size, read from a proxy kept for the next draft", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-draft-"));
    const saved = process.env.MOCKINGBIRD_HOME;
    try {
      process.env.MOCKINGBIRD_HOME = join(dir, "home");
      // Bigger than 1080 on its short side, so it's drafted from a proxy.
      Bun.spawnSync([
        ...[
          "ffmpeg",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=1440x2560:rate=30:duration=3",
        ],
        ...[
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:duration=3",
          "-pix_fmt",
          "yuv420p",
          join(dir, "big.mp4"),
        ],
      ]);
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      await tool("edit").run({
        project,
        ops: [{ op: "add", type: "clip", path: "big.mp4", from: 0.5, to: 2.5 }],
      });
      expect(await tool("render").run({ project, draft: true })).toStartWith(
        join(dir, "edit-draft-1.mp4"),
      );
      const size = (file: string) =>
        Bun.spawnSync([
          ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
          ...["-show_entries", "stream=width,height", "-of", "csv=p=0", file],
        ])
          .stdout.toString()
          .trim();
      // Half the source's size, not the 720-line proxy's.
      expect(size(join(dir, "edit-draft-1.mp4"))).toBe("720,1280");
      expect(seconds(join(dir, "edit-draft-1.mp4"))).toBeCloseTo(2, 1);
      const proxies = join(dir, "home", "cache", "proxies");
      expect(readdirSync(proxies)).toHaveLength(1);
      await tool("render").run({ project, draft: true });
      expect(readdirSync(proxies)).toHaveLength(1);
      // The sound alone, asked for as a draft too: there's no picture to make smaller.
      expect(await tool("render").run({ project, draft: true, sound: true })).toContain(".m4a");
    } finally {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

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
      // A file whose length ffprobe can't tell is scanned over the range asked for.
      // Matroska written to a pipe has no duration.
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
      const unknown = (await tool?.run({ path: raw, from: 1, to: 5 })) ?? "";
      expect(unknown).toContain(": 2 cuts from 00:01.00 to 00:05.00");
      const toEnd = (await tool?.run({ path: raw })) ?? "";
      expect(toEnd).toContain(": 2 cuts from 00:00.00 to the end (its length is unknown)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

test("an insert or adjustment layer refuses an effect that would do nothing there (#257)", async () => {
  const render = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "render") as { run: (a: Record<string, unknown>) => Promise<string> };
  const clips = [{ from: 0, to: 2 }];
  // The source only has to be there: the effects are refused before it's read.
  const dir = mkdtempSync(join(tmpdir(), "mb-fx-"));
  const path = join(dir, "a.mp4");
  writeFileSync(path, "");
  await expect(
    render.run({
      path,
      clips,
      inserts: [{ path: "/b.mp4", from: 0, to: 1, effects: [{ name: "gain", db: 6 }] }],
    }),
  ).rejects.toThrow("inserts[0].effects[0]: gain works on a clip");
  await expect(
    render.run({
      path,
      clips,
      adjust: [{ from: 0, to: 1, effects: [{ name: "interpolate" }] }],
    }),
  ).rejects.toThrow("adjust[0].effects[0]: interpolate works on a clip");
  rmSync(dir, { recursive: true, force: true });
});
