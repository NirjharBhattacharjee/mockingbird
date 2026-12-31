import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";

setDefaultTimeout(60_000);

/** 64x48, red then blue, half a second each: `img2webp -lossless -d 500`. ffmpeg may have no encoder. */
const WEBP =
  "UklGRpAAAABXRUJQVlA4WAoAAAACAAAAPwAALwAAQU5JTQYAAAD/////AABBTk1GLgAAAAAAAAAAAD8AAC8AAPQBAAJWUDhMFQAAAC8/wAsABxD1j/4HgITwf70Y0f/UDwBBTk1GLgAAAAAAAAAAAD8AAC8AAPQBAABWUDhMFQAAAC8/wAsABxDR//4HgITwf70Y0f/UDwA=";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a moving picture laid over a video", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  // An ffmpeg before 9 reads no animated WebP.
  const readsWebp = Bun.spawnSync(["ffmpeg", "-hide_banner", "-demuxers"])
    .stdout.toString()
    .includes("webp_anim");

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-insert-moving-"));
    const color = (c: string) => ["-f", "lavfi", "-i", `color=${c}:s=64x48:r=10:d=0.5`];
    const redThenBlue = [...color("red"), ...color("blue"), "-filter_complex", "concat=n=2"];
    run(
      ...["-f", "lavfi", "-i", "color=green:s=64x48:r=10:d=1", "-pix_fmt", "yuv420p"],
      at("base.mp4"),
    );
    run(...redThenBlue, "-f", "apng", at("anim.png"));
    run(...redThenBlue, at("anim.gif"));
    run(...redThenBlue, "-pix_fmt", "yuv420p", at("clip.mp4"));
    copyFileSync(at("clip.mp4"), at("clip.jpg"));
    writeFileSync(at("anim.webp"), Buffer.from(WEBP, "base64"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const laid = async (name: string) => {
    const out = at(`${name}.out.mp4`);
    await render(at("base.mp4"), [{ from: 0, to: 1 }], {
      inserts: [{ path: at(name), from: 0, to: 1 }],
      out,
    });
    // Red, green and blue of the middle pixel.
    return (t: number) => [
      ...run(
        ...["-ss", String(t), "-i", out, "-frames:v", "1"],
        ...["-vf", "format=rgb24,crop=1:1:iw/2:ih/2", "-f", "rawvideo", "-"],
      ),
    ];
  };

  for (const name of ["anim.gif", "anim.png", "clip.jpg", "anim.webp"]) {
    test(`${name} moves, or is said not to be readable (#1383)`, async () => {
      if (name === "anim.webp" && !readsWebp) {
        await expect(laid(name)).rejects.toThrow("an animated WebP takes ffmpeg 9 or newer");
        return;
      }
      const pixel = await laid(name);
      const [early = [], late = []] = [pixel(0.2), pixel(0.8)];
      expect(early[0]).toBeGreaterThan(180);
      expect(early[2]).toBeLessThan(80);
      expect(late[2]).toBeGreaterThan(180);
      expect(late[0]).toBeLessThan(80);
    });
  }
});
