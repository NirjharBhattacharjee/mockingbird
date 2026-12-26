import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";
import { BEEPS, beeps, FLASHES, ffmpeg, near, seconds, X264 } from "./beeps.ts";

/** The limiter every video's sound goes through moves none of it (#1218). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the limiter's delay (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-limit-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test("a click is within 1 ms of its place in a draft, final, copied and cached render", async () => {
    const file = join(dir, "clicks.mov");
    ffmpeg(
      ...["-f", "lavfi", "-i", BEEPS, "-f", "lavfi", "-i", FLASHES],
      ...["-map", "1:v", "-map", "0:a", ...X264, "-c:a", "pcm_s16le", file],
    );
    const effects = [{ name: "vignette" }]; // so the picture isn't copied
    const ways = {
      draft: { clip: { effects }, how: { draft: true } },
      final: { clip: { effects }, how: {} },
      copied: { clip: {}, how: {} },
      cached: { clip: { effects }, how: { cache: true } },
      "cached again": { clip: { effects }, how: { cache: true } },
    };
    for (const [name, { clip, how }] of Object.entries(ways)) {
      const out = join(dir, `${name}.mp4`);
      await render(file, [{ from: 0, to: 6, ...clip }], { ...how, out });
      near(name, beeps(out), seconds(0, 6), 0.001);
      // Full scale in, so the limiter is what holds the peaks.
      const peak = await truePeak(out);
      expect([name, peak <= -1.5]).toEqual([name, true]);
    }
  }, 120_000);
});

async function truePeak(file: string) {
  const proc = Bun.spawn(
    ["ffmpeg", "-nostdin", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { stderr: "pipe" },
  );
  const said = await new Response(proc.stderr).text();
  return Number([...said.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].at(-1)?.[1]);
}
