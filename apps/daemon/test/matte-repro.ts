// TEMPORARY (#1388): draws behind.html many times and says which frames differ.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";

const RUNS = Number(process.env.RUNS ?? 200);
const AT_ONCE = Number(process.env.AT_ONCE ?? 1);
const [W, H, FPS] = [320, 180, 10];
const dir = mkdtempSync(join(tmpdir(), "mb-matte-"));
const kept = join(process.cwd(), "repro");
mkdirSync(kept, { recursive: true });

const ff = (args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args]);
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout;
};

copyFileSync(
  join(PLUGIN, "skills", "motion-graphics", "recipes", "behind.html"),
  join(dir, "behind.html"),
);
const person = `color=black:s=${W}x${H}:r=${FPS}:d=1,drawbox=x=iw/3:w=iw/3:h=ih:c=white:t=fill:enable='lt(n,5)'`;
const tv = "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p";
ff(["-f", "lavfi", "-i", person, "-vf", tv, "-g", "1", join(dir, "talk-matte.mp4")]);

const motion = mcpTools(
  async () => ({}),
  () => {},
).find((t) => t.name === "motion");

/** Each frame's type pixels: all of them, and those in the middle third. */
const counts = (raw: Uint8Array) =>
  Array.from({ length: raw.length / (W * H * 3) }, (_, n) => {
    let all = 0;
    let middle = 0;
    for (let i = 0; i < W * H; i++) {
      const o = (n * W * H + i) * 3;
      if ((raw[o] as number) > 200 && (raw[o + 1] as number) < 130 && (raw[o + 2] as number) < 100) {
        all++;
        const x = (i % W) / W;
        if (x > 0.36 && x < 0.64) middle++;
      }
    }
    return `${all}/${middle}`;
  });

const seen = new Map<string, { runs: number[]; frames: string[]; counts: string[] }>();
let next = 0;
const worker = async () => {
  while (next < RUNS) {
    const go = next++;
    const out = join(dir, `${go}.mp4`);
    await motion?.run({
      script: join(dir, "behind.html"),
      ...{ size: `${W}x${H}`, duration: 1, fps: FPS, out },
    });
    const md5 = ff(["-i", out, "-map", "0:v", "-f", "framemd5", "-"]).toString();
    const frames = md5
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(",").at(-1)?.trim() as string);
    const key = frames.join();
    let one = seen.get(key);
    if (!one) {
      one = { runs: [], frames, counts: counts(ff(["-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])) };
      seen.set(key, one);
      copyFileSync(out, join(kept, `video-${seen.size}-run-${go}.mp4`));
    }
    one.runs.push(go);
    rmSync(out, { force: true });
  }
};
await Promise.all(Array.from({ length: AT_ONCE }, worker));

const all = [...seen.values()].sort((a, b) => b.runs.length - a.runs.length);
console.log(`${RUNS} draws, ${AT_ONCE} at once: ${all.length} different video(s)`);
for (const v of all) {
  const differ = v.frames.flatMap((f, i) => (f === all[0]?.frames[i] ? [] : [i]));
  console.log(`${v.runs.length}x, frames differing from the commonest: [${differ}]`);
  console.log(`  type pixels all/middle per frame: ${v.counts.join(" ")}`);
}
rmSync(dir, { recursive: true, force: true });
process.exit(all.length === 1 ? 0 : 1);
