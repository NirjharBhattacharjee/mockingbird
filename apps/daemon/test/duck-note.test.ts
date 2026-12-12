import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

type Tool = {
  name: string;
  inputSchema: {
    properties: Record<string, { description?: string; properties?: Record<string, unknown> }>;
  };
  run: (a: Record<string, unknown>) => Promise<string>;
};
const tools = mcpTools(
  async () => ({}),
  () => {},
) as unknown as Tool[];
const render = tools.find((t) => t.name === "render") as Tool;

test("render's ducking threshold is advertised and bounded as the engine takes it", () => {
  const ducking = render.inputSchema.properties.ducking as {
    description: string;
    properties: Record<string, unknown>;
  };
  const { threshold } = ducking.properties;
  expect(threshold).toMatchObject({ minimum: 0.000976563, maximum: 1 });
  expect(ducking.description).toContain("0.000976563-1");
});

describe.skipIf(!Bun.which("ffmpeg"))("the ducking note (needs ffmpeg)", () => {
  const ffmpeg = (...args: string[]) =>
    Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", ...args]);
  const dir = mkdtempSync(join(tmpdir(), "mb-duck-"));
  const bed = join(dir, "bed.wav");
  const silent = join(dir, "silent.mp4");
  const spoken = join(dir, "spoken.mp4");
  // In beforeAll, not the describe body: bun runs the body even when skipIf skips its tests.
  beforeAll(() => {
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=220:duration=2", bed);
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=160x96:rate=10:duration=1", silent);
    ffmpeg(
      ...["-f", "lavfi", "-i", "testsrc=size=160x96:rate=10:duration=1"],
      ...["-f", "lavfi", "-i", "sine=frequency=330:duration=1", "-shortest", spoken],
    );
  });
  const run = (path: string, out: string) =>
    render.run({
      path,
      clips: [{ from: 0, to: 1 }],
      audio: [{ path: bed, duck: true }],
      out: join(dir, out),
    });

  test("a video with no sound has nothing to duck under, so the result doesn't claim it", async () => {
    expect(await run(silent, "a.mp4")).not.toContain("ducked under the speech");
  });

  test("a video with sound says how the music ducked", async () => {
    expect(await run(spoken, "b.mp4")).toContain("ducked under the speech");
  });
});
