import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-gpu-pages-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (name: string, args: Record<string, unknown>) =>
  mcpTools(
    async () => ({}),
    () => {},
  )
    .find((t) => t.name === name)
    ?.run(args);

/** The first pixel of `video` at `t` seconds. */
const pixel = (video: string, t: number) => [
  ...Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-ss", String(t), "-i", video, "-frames:v", "1"],
    ...["-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]).stdout,
];
const green = ([r = 255, g = 0, b = 255]: number[]) => r < 60 && g > 200 && b < 60;

/** A page that fills itself green on the Mac's GPU and red in software, with its WebGL here or in a file beside it. */
function page(name: string, beside: boolean): string {
  const script = `const c = document.body.appendChild(document.createElement("canvas"));
    [c.width, c.height] = [mockingbird.width, mockingbird.height];
    const gl = c.getContext("webgl2", { preserveDrawingBuffer: true });
    const metal = /Metal/.test(gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL));
    mockingbird.draw = () => { gl.clearColor(metal ? 0 : 1, metal ? 1 : 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); };`;
  if (beside) writeFileSync(join(dir, `${name}.js`), script);
  const path = join(dir, `${name}.html`);
  const tag = beside ? `<script src="${name}.js"></script>` : `<script>${script}</script>`;
  writeFileSync(path, `<!doctype html><body style="margin:0">${tag}</body>`);
  return path;
}

// The GPU is a Mac's: elsewhere every page is drawn in software.
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform !== "darwin")(
  "WebGL on the GPU through the tools (#984, #942)",
  () => {
    test.each([
      ["in the page", false],
      ["in a file beside it", true],
    ])(
      "motion, look and an insert, the code %s",
      async (_, beside) => {
        const name = beside ? "beside" : "inline";
        const script = page(name, beside);
        const drawn = join(dir, `${name}-motion.mp4`);
        await run("motion", { script, size: "64x64", duration: 0.3, out: drawn });
        expect(green(pixel(drawn, 0))).toBe(true);

        // A look of colours and type, which says nothing of 3D: the page does.
        const file = join(dir, `${name}.look.ts`);
        const pieces = "surface title label node box link store stat mark finish";
        writeFileSync(
          file,
          `const pieces = "${pieces}".split(" ");
           export default { id: "plain", name: "Plain", category: "Test", make: () => Object.fromEntries(pieces.map((p) => [p, () => {}])) };`,
        );
        const board = join(dir, `${name}-board.mp4`);
        const options = { board: { title: "Hi" }, duration: 1, size: "64x64", out: board };
        await run("look", { file, page: script, ...options });
        expect(green(pixel(board, 0))).toBe(true);

        const talk = join(dir, "talk.mp4");
        Bun.spawnSync([
          ...[
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=320x240:r=30:d=2",
          ],
          ...["-pix_fmt", "yuv420p", talk],
        ]);
        const project = join(dir, `${name}.json`);
        await run("edit", {
          project,
          ops: [
            { op: "add", type: "clip", path: talk, from: 0, to: 2 },
            { op: "add", type: "overlay", page: script, clip: "c1", from: 0.5, to: 1.5 },
            { op: "set", look: { skipped: true } },
          ],
        });
        await run("render", { project });
        expect(green(pixel(join(dir, `${name}-render-1.mp4`), 1))).toBe(true);
      },
      60_000,
    );
  },
);
