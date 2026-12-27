import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeVideoSource } from "@mockingbird/video";
import { probe } from "../src/inspect/probe.ts";
import { inspectTools } from "../src/inspect/tools.ts";
import { transcriptTools } from "../src/transcript/tools.ts";
import { PADS } from "./beeps.ts";

/** The inspection tools answer a reasonable call (#936, #938). ffmpeg only: no model. */
const tool = (name: string) => {
  const found = [
    ...inspectTools,
    ...transcriptTools(
      () => {},
      async () => "",
    ),
  ].find((t) => t.name === name);
  if (!found) throw new Error(name);
  return async (args: Record<string, unknown>) => String(await found.run(args));
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("inspection tools (integration)", () => {
  let dir = "";
  let silent = "";
  let long = "";
  const ffmpeg = (...args: string[]) =>
    expect(Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]).exitCode).toBe(0);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-honest-"));
    silent = join(dir, "screen.mp4");
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-t", "4", silent);
    long = join(dir, "long.wav");
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=220:sample_rate=16000", "-t", "320", long);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a browser's recording, which doesn't store its length, is read to its end (#883)", async () => {
    // Written to a pipe, so ffmpeg can't go back and put the length in, as MediaRecorder doesn't.
    const made = Bun.spawnSync([
      ...[
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=320x180:rate=25",
      ],
      ...["-f", "lavfi", "-i", "sine=sample_rate=48000", "-t", "4", "-c:v", "libvpx-vp9"],
      ...["-deadline", "realtime", "-c:a", "libopus", "-live", "1", "-f", "webm", "pipe:1"],
    ]);
    const path = join(dir, "browser.webm");
    writeFileSync(path, made.stdout);
    // ffmpeg 8.0 has its 7 ms of Opus padding before the picture, so 4.0 s is in it too.
    expect((await tool("frames")({ path, every: 1 })).split("\n")).toHaveLength(PADS ? 5 : 4);
    expect(await tool("pauses")({ path })).toContain('{"from":0,"to":4');
    expect(await tool("scopes")({ path })).toContain("0.00-4.0");
    const box = { x: 0.4, y: 0.4, w: 0.1, h: 0.1 };
    expect(JSON.parse(await tool("track")({ path, to: 2, box })).points.length).toBeGreaterThan(9);
    expect(await tool("measure")({ path })).toContain("length 4.0s");
    const { duration } = await probeVideoSource(path, Date.now() + 60_000);
    expect(duration).toBeCloseTo(4, 1);
    // A picture's one packet isn't a length.
    const picture = join(dir, "still.png");
    ffmpeg("-f", "lavfi", "-i", "color=size=64x64", "-frames:v", "1", picture);
    expect((await probe(picture)).seconds).toBe(0);
  }, 60_000);

  test("measure gives the size a phone's video is shown at, and none for sound alone (#883)", async () => {
    const path = join(dir, "phone.mp4");
    ffmpeg("-display_rotation", "90", "-i", silent, "-c", "copy", path);
    expect(await tool("measure")({ path })).toContain("size 180x320\n");
    expect(await tool("measure")({ path: long })).toContain("size no picture\nlength 320.0s");
  }, 60_000);

  test("scopes measures a stretch under half a second (#936)", async () => {
    expect(await tool("scopes")({ path: silent, from: 1, to: 1.3 })).toContain("1.00-1.30 s");
  }, 60_000);

  test("a video with no sound is named as one by every tool that hears it (#936)", async () => {
    const no = `${silent} has no sound; use frames or screen_changes`;
    for (const [name, args] of [
      ["transcribe", { path: silent }],
      ["pauses", { path: silent }],
      ["audio_stats", { path: silent }],
      ["sync", { paths: [long, silent] }],
    ] as const) {
      await expect(tool(name)(args)).rejects.toThrow(no);
    }
  }, 60_000);

  test("frames takes stills under a second apart, labelled with their times (#936)", async () => {
    const out = await tool("frames")({ path: silent, every: 0.25, from: 1.5, to: 3.5 });
    expect(out.split("\n").map((l) => l.split(" ")[0])).toEqual(
      ["01.50", "01.75", "02.00", "02.25", "02.50", "02.75", "03.00", "03.25"].map(
        (t) => `[00:${t}]`,
      ),
    );
    const many = join(dir, "many.mp4");
    ffmpeg("-f", "lavfi", "-i", "color=size=64x64:rate=25", "-t", "10", many);
    const lines = (await tool("frames")({ path: many, every: 0.04 })).split("\n");
    expect(lines).toHaveLength(201);
    expect(lines.at(-1)).toBe(
      "200 stills; a call reads at most 200 times, so call again with from: 8 for the rest.",
    );
  }, 120_000);

  test("frames drops a still ffmpeg numbers past the last time asked for (#936)", async () => {
    const film = join(dir, "film.mkv");
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=64x64:rate=24", "-t", "6", film);
    const lines = (await tool("frames")({ path: film, every: 0.05, from: 0.35, to: 5 })).split(
      "\n",
    );
    expect(lines.join("\n")).not.toContain("NaN");
    expect(lines).toHaveLength(93);
  }, 60_000);

  test("audio_stats reads the tempo from five minutes of a long file, and says which (#938)", async () => {
    expect(await tool("audio_stats")({ path: long })).toContain("read from 0:00.0 to 5:00.0 only");
  }, 120_000);
});

test("transcribe refuses from and to with a project (#936)", async () => {
  const project = join(tmpdir(), "mockingbird-honest-none.json");
  writeFileSync(project, JSON.stringify({ version: 1 }));
  for (const range of [{ from: 5 }, { to: 6 }]) {
    await expect(tool("transcribe")({ project, ...range })).rejects.toThrow(
      "`from` and `to` go with a `path`, not a `project`.",
    );
  }
  // Null is not given, as elsewhere: it gets past the refusal to the missing words.
  await expect(tool("transcribe")({ project, from: null, to: null })).resolves.toBe("");
  rmSync(project);
});
