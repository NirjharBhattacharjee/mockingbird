// Bundles the workspace's page into apps/web/dist: index.html with hashed,
// minified JS and CSS beside it. The server serves that folder, so every file
// is same-origin and nothing is fetched from the network.
import { rmSync } from "node:fs";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const outdir = join(import.meta.dir, "dist");
rmSync(outdir, { recursive: true, force: true });

const started = performance.now();
const result = await Bun.build({
  entrypoints: [join(import.meta.dir, "index.html")],
  outdir,
  minify: true,
  // Absolute, so the page still finds its files when the server sends it for another path.
  publicPath: "/",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  console.error("apps/web: build failed");
  process.exit(1);
}
const bytes = result.outputs.reduce((sum, o) => sum + o.size, 0);
console.log(
  `apps/web: ${result.outputs.length} files, ${Math.round(bytes / 1024)} KB, in ${Math.round(performance.now() - started)} ms`,
);
