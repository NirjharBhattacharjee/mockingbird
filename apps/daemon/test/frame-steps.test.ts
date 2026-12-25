import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { frames } from "../src/inspect/frames.ts";

/** `frames` a frame apart gives every frame, each once, over calls joined by `from` (#969). */

const run = (...args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout;
};
const RATES = { "23.976": 24000 / 1001, "24": 24, "29.97": 30000 / 1001, "30": 30, "60": 60 };

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("stills a frame apart", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-steps-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Three seconds whose every frame is a grey of its own, two levels from the next. */
  const numbered = (file: string, rate: string, keep = "null") =>
    run(
      ...["-f", "lavfi", "-i", `color=black:s=64x36:r=${rate}:d=3,format=yuv420p`],
      ...["-vf", `geq=lum='20+mod(N,100)*2':cb=128:cr=128,${keep}`, "-fps_mode", "passthrough"],
      ...["-c:v", "libx264", "-qp", "0", at(file)],
    );
  /** The frames, modulo 100, that a call with a sheet of up to 40 gave, and where it says to go on from. */
  const call = async (file: string, every: number, from: number, to?: number) => {
    let sheet = "";
    const said = await frames(at(file), every, {
      ...{ from, to, sheet: true },
      show: (jpeg) => {
        sheet = jpeg;
      },
    });
    const vf = "scale=1:1:flags=area,format=gray";
    const seen = run("-i", join(dirname(sheet), "%04d.jpg"), "-vf", vf, "-f", "rawvideo", "-");
    return {
      // A JPEG's grey is full range, the footage's isn't.
      seen: [...seen].map((v) => Math.round(((v * 219) / 255 + 16 - 20) / 2)),
      next: Number(said.match(/with from: ([\d.]+)/)?.[1] ?? Number.NaN),
    };
  };
  const counted = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => (from + i) % 100);

  for (const [name, rate] of Object.entries(RATES))
    for (const type of ["mp4", "mkv"])
      test(`${name} a second, .${type}: none twice and none missed`, async () => {
        const file = `${name}.${type}`;
        numbered(file, name === "23.976" ? "24000/1001" : name === "29.97" ? "30000/1001" : name);
        // A frame as a number, and as the tool rounds it when it asks for a longer step.
        for (const every of [1 / rate, Number((1 / rate).toFixed(4))]) {
          const first = await call(file, every, 5 / rate);
          // As it says, and to the millisecond, as a still's label has it.
          for (const next of [first.next, Number(first.next.toFixed(3))]) {
            const second = await call(file, every, next, next + 20.5 / rate);
            expect([every, ...first.seen, ...second.seen]).toEqual([every, ...counted(5, 61)]);
          }
        }
        // The last frames, and no call after them.
        const end = await call(file, 1 / rate, 3 - 8 / rate);
        const frame = Math.round(3 * rate) - 1;
        expect(end.seen.at(-1)).toBe(frame % 100);
        expect(end.next).toBeNaN();
      }, 60_000);

  test("a recording with a gap: each frame, and the last before the gap while it lasts", async () => {
    for (const type of ["mp4", "mkv"]) {
      numbered(`gap.${type}`, "30", "select='not(between(n,20,29))'");
      const { seen } = await call(`gap.${type}`, 1 / 30, 0.2, 1.2);
      const held = Array.from({ length: 10 }, () => 19);
      expect([type, ...seen]).toEqual([type, ...counted(6, 14), ...held, ...counted(30, 6)]);
    }
  }, 60_000);

  test("a second a frame: stills closer than that, up to where the picture ends", async () => {
    numbered("slow.mp4", "1");
    run("-i", at("slow.mp4"), "-f", "lavfi", "-i", "sine=d=6", "-c:v", "copy", at("slow-on.mp4"));
    // The next frame at each, and the last one from when it starts: the render's rule.
    expect((await call("slow.mp4", 0.4, 0, 1.9)).seen).toEqual([0, 1, 1, 2, 2]);
    expect((await call("slow-on.mp4", 0.5, 0.5)).seen).toEqual([1, 1, 2, 2, 2]);
  }, 60_000);

  test("past the picture's end it says so, where the sound goes on", async () => {
    numbered("short.mp4", "30");
    const sound = ["-f", "lavfi", "-i", "sine=d=5", "-c:v", "copy"];
    run("-i", at("short.mp4"), ...sound, at("sound.mp4"));
    for (const every of [1 / 30, 9])
      await expect(frames(at("sound.mp4"), every, { from: 4 })).rejects.toThrow("ends before it");
  });
});
