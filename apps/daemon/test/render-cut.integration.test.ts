import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";
import { CLIPS_PER_PASS } from "../src/render/batch.ts";
import { mockingbirdHome } from "../src/runtime.ts";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the cut (integration)", () => {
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
});
