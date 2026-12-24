import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a project's render (integration)", () => {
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

  test("a text, an insert and an adjustment shorter than a frame are each on one frame (#1089)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-short-"));
    try {
      const make = (file: string, colour: string) =>
        Bun.spawnSync([
          ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i"],
          ...[`color=${colour}:size=320x240:rate=30:duration=5`, "-pix_fmt", "yuv420p"],
          join(dir, file),
        ]);
      make("grey.mp4", "0x606060");
      make("white.mp4", "white");
      const tool = (name: string) =>
        mcpTools(
          async () => ({}),
          () => {},
        ).find((t) => t.name === name) as { run: (a: Record<string, unknown>) => Promise<string> };
      const project = join(dir, "edit.json");
      const effects = [{ name: "color", exposure: 1 }];
      await tool("edit").run({
        project,
        ops: [
          { op: "add", type: "clip", path: "grey.mp4", from: 0, to: 4 },
          { op: "add", type: "insert", path: "white.mp4", from: 1.001, to: 1.012 },
          { op: "add", type: "adjust", effects, from: 2.001, to: 2.012 },
          { op: "add", type: "text", text: "WWWWWWWW", from: 3.001, to: 3.012 },
          { op: "set", look: { skipped: true } },
        ],
      });
      await tool("render").run({ project, draft: true });
      const [w, h] = [80, 60];
      const all = Bun.spawnSync([
        ...["ffmpeg", "-v", "error", "-i", join(dir, "edit-draft-1.mp4"), "-vf"],
        ...[`scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-"],
      ]).stdout;
      expect(all.length / (w * h)).toBe(120);
      const changed = Array.from({ length: 120 }, (_, n) => n).filter((n) => {
        const frame = all.subarray(n * w * h, (n + 1) * w * h);
        return frame.some((v, k) => Math.abs(v - (all[k] as number)) > 20);
      });
      // Without a Chrome a text can be drawn another way, or be a subtitle.
      expect(changed.filter((n) => n !== 90)).toEqual([30, 60]);
      if (findChrome()) expect(changed).toContain(90);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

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
});
