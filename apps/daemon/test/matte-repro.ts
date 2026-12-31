// TEMPORARY (#1388): draws behind.html many times and says which frames differ.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const RECIPE = process.env.RECIPE ?? "behind";
const PAGE_FPS = Number(process.env.PAGE_FPS ?? FPS);
const html =
  process.env.VARIANT === "original"
    ? Bun.spawnSync([
        "git",
        "show",
        `origin/staging:plugin/skills/motion-graphics/recipes/${RECIPE}.html`,
      ]).stdout
    : readFileSync(join(PLUGIN, "skills", "motion-graphics", "recipes", `${RECIPE}.html`));
writeFileSync(join(dir, "page.html"), html);
// White from the left, wider by a twelfth each frame: no two frames are alike.
const wider = `color=black:s=${W}x${H}:r=${FPS}:d=1,format=gray,geq=lum='if(lt(X,W*(N+1)/12),255,0)'`;
const tv = "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p";
for (const name of ["talk-matte.mp4", "clip.mp4"])
  ff(["-f", "lavfi", "-i", wider, "-vf", tv, "-g", "1", join(dir, name)]);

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
      if (
        (raw[o] as number) > 200 &&
        (raw[o + 1] as number) < 130 &&
        (raw[o + 2] as number) < 100
      ) {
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
      script: join(dir, "page.html"),
      ...{ size: `${W}x${H}`, duration: Number(process.env.DURATION ?? 1), fps: PAGE_FPS, out },
    });
    const md5 = ff(["-i", out, "-map", "0:v", "-f", "framemd5", "-"]).toString();
    const frames = md5
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(",").at(-1)?.trim() as string);
    const key = frames.join();
    let one = seen.get(key);
    if (!one) {
      one = {
        runs: [],
        frames,
        counts: counts(ff(["-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])),
      };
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
console.log(`commonest ${Bun.hash([...seen.keys()].find((k) => seen.get(k) === all[0]) ?? "")}`);
for (const v of all) {
  const differ = v.frames.flatMap((f, i) => (f === all[0]?.frames[i] ? [] : [i]));
  console.log(`${v.runs.length}x, frames differing from the commonest: [${differ}]`);
  console.log(`  type pixels all/middle per frame: ${v.counts.join(" ")}`);
}
rmSync(dir, { recursive: true, force: true });
process.exit(all.length === 1 ? 0 : 1);
