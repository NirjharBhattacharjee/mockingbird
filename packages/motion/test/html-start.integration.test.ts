import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";

/** MOCKINGBIRD_CHROME, or the one `mockingbird models pull chrome` put in ~/.mockingbird/bin. */
function chrome(): string {
  if (process.env.MOCKINGBIRD_CHROME) return process.env.MOCKINGBIRD_CHROME;
  const bin = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "bin");
  for (const version of existsSync(bin) ? readdirSync(bin) : []) {
    if (!version.startsWith("chrome-headless-shell-")) continue;
    for (const build of readdirSync(join(bin, version))) {
      const exe = process.platform === "win32" ? ".exe" : "";
      const program = join(bin, version, build, `chrome-headless-shell${exe}`);
      if (existsSync(program)) return program;
    }
  }
  throw new Error("No Chrome: run `mockingbird models pull chrome`, or set MOCKINGBIRD_CHROME.");
}

const dir = mkdtempSync(join(tmpdir(), "html-start-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Each frame of `video` as RGBA bytes. */
const frames = (video: string, size: number) => {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
  ]).stdout;
  return Array.from({ length: raw.length / size }, (_, i) =>
    Buffer.from(raw.subarray(i * size, (i + 1) * size)),
  );
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("renderHtml's start (integration)", () => {
  test("a page captured from 1.5 s draws what it does from 0, history and all (#649)", async () => {
    // A dot a frame from Math.random, every one kept, and an animation started at frame 3:
    // frame 20 is right only if frames 0 to 19 were stepped first.
    const page = join(dir, "dots.html");
    writeFileSync(
      page,
      `<!doctype html><body style="margin:0"><canvas id="c" width="64" height="48"></canvas>
       <div id="d" style="position:fixed;right:0;top:0;width:8px;height:8px"></div><script>
         const c = document.getElementById("c").getContext("2d");
         const dots = [];
         mockingbird.draw = (t, m) => {
           dots.push([Math.random() * 64, Math.random() * 48]);
           c.clearRect(0, 0, 64, 48);
           c.fillStyle = "rgb(250,200,0)";
           for (const [x, y] of dots) c.fillRect(x, y, 2, 2);
           if (m.frame === 3) document.getElementById("d").animate(
             [{ background: "rgb(0,0,0)" }, { background: "rgb(0,0,250)" }],
             { duration: 2000, fill: "both" });
         };
       </script></body>`,
    );
    const options = {
      chrome: chrome(),
      width: 64,
      height: 48,
      fps: 10,
      duration: 2.5,
      alpha: true,
    };
    const whole = join(dir, "whole.mov");
    const part = join(dir, "part.mov");
    expect(await renderHtml(page, { ...options, out: whole, tabs: 3 })).toBe(25);
    expect(await renderHtml(page, { ...options, out: part, tabs: 3, start: 1.5 })).toBe(10);
    const [all, late] = [frames(whole, 64 * 48 * 4), frames(part, 64 * 48 * 4)];
    expect(late).toHaveLength(10);
    // Byte for byte the last 10 frames, and not the first 10, which have fewer dots.
    expect(late).toEqual(all.slice(15));
    expect(late[0]?.equals(all[0] as Buffer)).toBe(false);
    await expect(renderHtml(page, { ...options, out: part, start: 2.5 })).rejects.toThrow(
      "start must be from 0 to under 2.5 s",
    );
  }, 60_000);

  test("the frames before a late start are stepped a second per call, not all in one (#649)", async () => {
    // One call for all of them outlasted Chrome's 60 s timeout on a page slow to draw:
    // this page fails any call that steps more than a second of frames.
    const page = join(dir, "slow.html");
    writeFileSync(
      page,
      `<!doctype html><body><script>
         const step = __mockingbird.step;
         __mockingbird.step = function (from, to, picture) {
           if (to - from + 1 > 10) throw new Error("stepped " + (to - from + 1) + " frames in one call");
           return step.call(this, from, to, picture);
         };
         mockingbird.draw = () => {};
       </script></body>`,
    );
    const out = join(dir, "slow.mov");
    const options = { chrome: chrome(), width: 32, height: 24, fps: 10, alpha: true, out };
    expect(await renderHtml(page, { ...options, duration: 62, start: 61, tabs: 2 })).toBe(10);
  }, 60_000);
});
