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
import { timeline } from "../src/render/camera.ts";
import { render } from "../src/render/cut.ts";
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
        // When it was made: a use sets its other times (#601).
        const made = statSync(
          join(dir, "home", "cache", "masks", masks()[0] as string),
        ).birthtimeMs;
        await run({ path: src, clips: [{ from: 0.5, to: 1.7, effects: [blur] }] });
        expect(masks()).toHaveLength(1);
        expect(
          statSync(join(dir, "home", "cache", "masks", masks()[0] as string)).birthtimeMs,
        ).toBe(made);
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
      // 9.65 s is 289.5 frames, and half goes to the later one: 105 + 87 + 98.
      expect(made.length).toBe(290);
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

  test("an edit in batches keeps a dissolve's length and a J or L cut's sync at the seam (#740)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      const source = join(dir, "source.mp4");
      // Silent for its first 15 s, then a tone.
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=160x120:rate=30:duration=30", "-f", "lavfi"],
        ...["-i", "aevalsrc='0.3*gte(t,15)*sin(2*PI*440*t)':d=30:s=48000"],
        ...["-pix_fmt", "yuv420p", source],
      ]);
      // Positive is a J cut into the first clip of the second batch, negative an L cut out of the one before.
      const edit = async (lead: number) => {
        const seam = CLIPS_PER_PASS;
        const clips = Array.from({ length: seam + 20 }, (_, i) => {
          // A J cut goes from silence to the tone at the seam, an L cut from the tone to silence.
          const from = (i < seam === lead > 0 ? 1 : 16) + (i % 50) * 0.2;
          const to = from + 0.2;
          return {
            ...{ from, to },
            ...(i === 60 && { transition: { type: "dissolve", duration: 0.1 } }),
            ...(i === seam - 1 && { sound: { from, to: to - lead } }),
            ...(i === seam && { sound: { from: from - lead, to } }),
          };
        });
        const out = join(dir, `lead${lead}.mp4`);
        const heard: number[] = [];
        await render(source, clips, { out, progress: (f) => heard.push(f) });
        const { starts, length } = timeline(clips);
        expect(Math.abs(seconds(out) - length)).toBeLessThan(1 / 30);
        // One bar over both batches and the pass after them, never going back.
        expect(heard).toEqual([...heard].sort((a, b) => a - b));
        expect(heard.some((f) => f > 0.42 && f <= 0.5)).toBe(true);
        const said = Bun.spawnSync([
          ...["ffmpeg", "-nostdin", "-i", out, "-af", "silencedetect=n=-40dB:d=0.5"],
          ...["-f", "null", "-"],
        ]).stderr.toString();
        const edge = said.match(lead > 0 ? /silence_end: ([\d.]+)/ : /silence_start: ([\d.]+)/);
        expect(Math.abs(Number(edge?.[1]) - ((starts[seam] as number) - lead))).toBeLessThan(0.03);
      };
      await edit(0.1);
      await edit(-0.1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("a short clip a transition brings in keeps its sound (#1073)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      const source = join(dir, "source.mp4");
      // Silent for its first 5 s, then a tone.
      Bun.spawnSync([
        ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
        ...["-i", "testsrc2=size=160x120:rate=30:duration=10", "-f", "lavfi"],
        ...["-i", "aevalsrc='0.3*gte(t,5)*sin(2*PI*440*t)':d=10:s=48000"],
        ...["-pix_fmt", "yuv420p", source],
      ]);
      const transition = { type: "dissolve", duration: 0.1 };
      const clips = [
        { from: 1, to: 3 },
        { from: 6, to: 6.2, transition },
        { from: 1, to: 3 },
      ];
      // The whole render and the sound alone join the sounds in graphs of their own.
      for (const soundOnly of [false, true]) {
        const out = join(dir, soundOnly ? "out.m4a" : "out.mp4");
        await render(source, clips, { out, soundOnly });
        const pcm = Bun.spawnSync([
          ...["ffmpeg", "-v", "error", "-i", out, "-map", "0:a"],
          ...["-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
        ]).stdout;
        const all = new Float32Array(new Uint8Array(pcm).buffer);
        const loud = (v: number) => Math.abs(v) > 0.02;
        // It fades in from 1.9 s and is cut at 2.1 s. ffmpeg 7 left it out.
        expect(all.findIndex(loud) / 48000).toBeCloseTo(1.9, 1);
        expect(all.findLastIndex(loud) / 48000).toBeCloseTo(2.1, 1);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("batches whose sources differ in channels or sample rate keep their pitch and sync (#740)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-render-"));
    try {
      /** A 440 Hz tone under a test picture, or no sound at all. */
      const make = (name: string, rate: number, channels: number) => {
        const file = join(dir, `${name}.mp4`);
        const tone = ["-f", "lavfi", "-i", `sine=frequency=440:duration=12:sample_rate=${rate}`];
        const made = Bun.spawnSync([
          ...["ffmpeg", "-loglevel", "error", "-f", "lavfi"],
          ...["-i", "testsrc2=size=160x120:rate=30:duration=12"],
          ...(channels ? [...tone, "-ac", String(channels)] : []),
          ...["-pix_fmt", "yuv420p", file],
        ]);
        if (made.exitCode !== 0) throw new Error(made.stderr.toString());
        return file;
      };
      const mono = make("mono", 48000, 1);
      const stereo = make("stereo", 48000, 2);
      const slow = make("slow", 44100, 1);
      const none = make("none", 48000, 0);
      /** All of a file's sound, decoded from its start: seeking, or asking for its length, hides the fault. */
      const sound = (file: string) => {
        const pcm = Bun.spawnSync([
          ...["ffmpeg", "-v", "error", "-i", file, "-map", "0:a"],
          ...["-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
        ]).stdout;
        return new Float32Array(new Uint8Array(pcm).buffer);
      };
      /** The pitch over the second from `at`: how often the sound goes up through 0. */
      const pitch = (all: Float32Array, at: number) =>
        all
          .slice(at * 48000, (at + 1) * 48000)
          .filter((v, i, x) => i > 0 && v >= 0 && (x[i - 1] as number) < 0).length;
      const seam = CLIPS_PER_PASS;
      const cut = (first: string, second: string, lead = 0) =>
        Array.from({ length: seam + 20 }, (_, i) => {
          const from = 1 + (i % 50) * 0.2;
          const to = from + 0.2;
          const path = i < seam ? first : second;
          return {
            path,
            from,
            to,
            ...(i === seam && lead && { sound: { from: from - lead, to } }),
          };
        });
      const check = async (first: string, second: string, tone = [440, 440], lead = 0) => {
        const out = join(dir, "out.mp4");
        rmSync(out, { force: true });
        await render(first, cut(first, second, lead), { out });
        const all = sound(out);
        expect(Math.abs(seconds(out) - 24)).toBeLessThan(1 / 30);
        expect(Math.abs(all.length / 48000 - 24)).toBeLessThan(1 / 30);
        for (const [i, at] of [10, 22].entries()) {
          expect(Math.abs(pitch(all, at) - (tone[i] as number))).toBeLessThan(12);
        }
      };
      await check(mono, stereo);
      await check(stereo, slow);
      await check(mono, slow);
      // Silence made for a clip with none is stereo at 48 kHz.
      await check(slow, none, [440, 0]);
      // Joined apart, for a J cut at the seam.
      await check(slow, stereo, [440, 440], 0.1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
