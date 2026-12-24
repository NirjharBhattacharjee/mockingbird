import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../src/mcp/tools.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-bad-shader-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = async (name: string, args: Record<string, unknown>) =>
  String(
    await mcpTools(
      async () => ({}),
      () => {},
    )
      .find((t) => t.name === name)
      ?.run(args),
  );

const CANVAS = `<canvas id="c" width="64" height="64"></canvas>`;
/** Pages whose fragment shader uses `colour`, which is nowhere. */
const BAD = {
  "three.js": `<script type="module">import * as THREE from "THREE";
    const r = new THREE.WebGLRenderer({ preserveDrawingBuffer: true }); r.setSize(64, 64); document.body.append(r.domElement);
    const scene = new THREE.Scene(); const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ fragmentShader: "void main() { gl_FragColor = vec4(colour, 1.); }" })));
    mockingbird.draw = () => r.render(scene, camera);</script>`,
  WebGL2: `${CANVAS}<script>const gl = c.getContext("webgl2", { preserveDrawingBuffer: true }); const p = gl.createProgram();
    for (const [kind, code] of [["VERTEX_SHADER", "void main() { gl_Position = vec4(0); }"], ["FRAGMENT_SHADER", "precision highp float; out vec4 o; void main() { o = vec4(colour, 1); }"]]) {
      const s = gl.createShader(gl[kind]); gl.shaderSource(s, "#version 300 es\\n" + code); gl.compileShader(s); gl.attachShader(p, s); }
    gl.linkProgram(p); mockingbird.draw = () => { gl.useProgram(p); gl.drawArrays(gl.TRIANGLES, 0, 3); };</script>`,
  WebGPU: `${CANVAS}<script type="module">const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const context = c.getContext("webgpu"); const format = navigator.gpu.getPreferredCanvasFormat(); context.configure({ device, format });
    const module = device.createShaderModule({ code: "@vertex fn v() -> @builtin(position) vec4f { return vec4f(0); } @fragment fn f() -> @location(0) vec4f { return vec4f(colour, 1); }" });
    const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
    mockingbird.draw = () => { const e = device.createCommandEncoder(); const pass = e.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline); pass.draw(3); pass.end(); device.queue.submit([e.finish()]); };</script>`,
};

// Only a Mac is sure to have WebGPU.
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform !== "darwin")(
  "a shader that doesn't compile (#985)",
  () => {
    test.each(Object.entries(BAD))(
      "in %s: its message is in the result of motion and of render, drawn now or before",
      async (name, html) => {
        const script = join(dir, `${name}.html`);
        writeFileSync(script, `<!doctype html><body style="margin:0">${html}</body>`);
        const args = { script, size: "64x64", duration: 0.5, out: join(dir, `${name}.mp4`) };
        // Which name the compiler didn't know.
        const why = /Warning: .*colour.*(undeclared|unresolved)|(undeclared|unresolved).*colour/s;
        expect(await run("motion", args)).toMatch(why);

        const talk = join(dir, "talk.mp4");
        Bun.spawnSync([
          ...["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=blue:s=64x64:r=30:d=2"],
          ...["-pix_fmt", "yuv420p", talk],
        ]);
        const project = join(dir, `${name}.json`);
        await run("edit", {
          project,
          ops: [
            { op: "add", type: "clip", path: talk, from: 0, to: 2 },
            { op: "add", type: "overlay", page: script, clip: "c1", from: 0.5, to: 1 },
            { op: "set", look: { skipped: true } },
          ],
        });
        for (const _ of ["now", "before"]) expect(await run("render", { project })).toMatch(why);
      },
      60_000,
    );
  },
);
