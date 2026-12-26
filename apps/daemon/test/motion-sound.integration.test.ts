import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-motion-sound-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(...argv: string[]): string {
  const { exitCode, stdout, stderr } = Bun.spawnSync(argv);
  if (exitCode !== 0) throw new Error(stderr.toString());
  return `${stdout}${stderr}`;
}

const seconds = (file: string, stream: "v" | "a") =>
  Number.parseFloat(
    run(
      ...["ffprobe", "-v", "error", "-select_streams", stream, "-show_entries"],
      ...["stream=duration", "-of", "csv=p=0", file],
    ),
  );

/** The music in a pinned headless Chrome's page over a video, through the `motion` tool. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("motion's sound (integration)", () => {
  // Picture and its own sound, in seconds: shorter, none, and longer.
  test.each([
    [5, 2],
    [5, 0],
    [2, 5],
  ])(
    "ducked music plays to the end over %d s of picture with %d s of sound (#886)",
    async (picture, sound) => {
      const name = `${picture}-${sound}`;
      const video = join(dir, `${name}.mp4`);
      run(
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", `color=blue:s=96x32:r=10:d=${picture}`],
        ...(sound ? ["-f", "lavfi", "-i", `sine=f=300:d=${sound}`] : []),
        ...["-pix_fmt", "yuv420p", video],
      );
      const music = join(dir, `${name}.wav`);
      run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=3000:d=12", music);
      const script = join(dir, `${name}.html`);
      writeFileSync(
        script,
        `<!doctype html><body><script>
mockingbird.audio = [{ path: "${name}.wav", duck: true }];
mockingbird.draw = () => {};
</script></body>`,
      );
      const out = join(dir, `${name}-out.mp4`);
      const tools = mcpTools(
        async () => ({}),
        () => {},
      );
      await tools.find((t) => t.name === "motion")?.run({ path: video, script, out, fps: 10 });

      const whole = Math.max(picture, sound);
      expect(Math.abs(seconds(out, "v") - whole)).toBeLessThan(0.11);
      expect(Math.abs(seconds(out, "a") - whole)).toBeLessThan(0.11);
      // The last half second at the music's pitch, which the video's own sound doesn't have.
      const end = run(
        ...["ffmpeg", "-nostdin", "-ss", String(whole - 0.5), "-i", out, "-vn", "-af"],
        ...["highpass=f=2000,highpass=f=2000,volumedetect", "-f", "null", "-"],
      );
      expect(Number(/mean_volume: (-?[\d.]+) dB/.exec(end)?.[1])).toBeGreaterThan(-50);
    },
    60_000,
  );

  test("mixing an impact hit at 0 over rendered speech stays under -1 dBTP without clipping", async () => {
    const speech = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
    const impact = join(
      import.meta.dir,
      "../../../plugin/skills/motion-graphics/assets/sfx/impact.wav",
    );
    const talk = join(dir, "talk.mp4");
    run(
      ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=6"],
      ...["-i", speech, "-af", "apad", "-t", "6", "-pix_fmt", "yuv420p", "-shortest", talk],
    );
    const tools = mcpTools(
      async () => ({}),
      () => {},
    );
    const cut = join(dir, "cut.mp4");
    await tools
      .find((t) => t.name === "render")
      ?.run({ path: talk, clips: [{ from: 0, to: 5.5 }], vertical: true, out: cut });
    const script = join(dir, "impact.html");
    writeFileSync(
      script,
      `<!doctype html><body><script>
mockingbird.audio = [{ path: ${JSON.stringify(impact)}, at: 0, volume: 0.9 }];
mockingbird.draw = () => {};
</script></body>`,
    );
    const out = join(dir, "impact-out.mp4");
    await tools.find((t) => t.name === "motion")?.run({ path: cut, script, out, fps: 10 });
    const scan = run(
      "ffmpeg",
      "-hide_banner",
      "-nostdin",
      "-i",
      out,
      "-af",
      "ebur128=peak=true+sample",
      "-f",
      "null",
      "-",
    );
    const peaks = [...scan.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].map((m) => Number(m[1]));
    expect(peaks.length).toBeGreaterThanOrEqual(2);
    const [samplePeak, truePeak] = peaks.slice(-2) as [number, number];
    expect(samplePeak).toBeLessThan(0);
    expect(truePeak).toBeLessThanOrEqual(-1);
  }, 60_000);
});
