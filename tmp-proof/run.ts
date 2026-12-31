import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = process.argv[2] as string;
const { mcpTools } = await import(join(root, "apps/daemon/src/mcp/tools.ts"));
const [recipe, clip, dir, size, fps, dur, times] = process.argv.slice(3) as string[];
mkdirSync(dir!, { recursive: true });
copyFileSync(recipe!, join(dir!, "page.html"));
copyFileSync(clip!, join(dir!, "clip.mp4"));
const motion = mcpTools(async () => ({}), () => {}).find((t: any) => t.name === "motion");
const seen = new Map<string, number>();
for (let go = 0; go < Number(times); go++) {
  const out = join(dir!, `${go}.mp4`);
  await motion.run({ script: join(dir!, "page.html"), size, duration: Number(dur), fps: Number(fps), out });
  const h = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", out, "-f", "md5", "-"]).stdout.toString().trim();
  seen.set(h, (seen.get(h) ?? 0) + 1);
 
}
console.log(dir, "videos:", [...seen.values()]);
