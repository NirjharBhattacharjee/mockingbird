import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "../src/index.ts";
import { chrome } from "./find-chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "html-gpu-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const size = { width: 64, height: 32, fps: 10, duration: 0.8 };

function page(name: string, html: string): string {
  const path = join(dir, `${name}.html`);
  writeFileSync(path, `<!doctype html><body style="margin:0">${html}</body>`);
  return path;
}

/** Each frame of `video` as RGBA. */
function frames(video: string): Uint8Array[] {
  const raw = Bun.spawnSync([
    ...["ffmpeg", "-v", "error", "-i", video, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
  ]).stdout;
  const bytes = size.width * size.height * 4;
  return Array.from({ length: raw.length / bytes }, (_, i) =>
    raw.subarray(i * bytes, (i + 1) * bytes),
  );
}
/** Red, green, blue and alpha at (x, 16), rounded to off, half and full. */
const at = (frame: Uint8Array | undefined, x: number) =>
  [...(frame ?? []).slice((16 * 64 + x) * 4, (16 * 64 + x) * 4 + 4)].map((v) =>
    v < 40 ? 0 : v > 215 ? 1 : 0.5,
  );

/** The pinned Chrome behind a script that changes the switches it's started with. */
function chromeWith(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/bash\n${body}\nexec ${JSON.stringify(chrome())} "\${args[@]}"\n`);
  chmodSync(path, 0o755);
  return path;
}
const noGpu = () => chromeWith("no-gpu", 'args=(--disable-gpu "$@")');
/** As a page without 3D was drawn before #984. */
const plain = () =>
  chromeWith(
    "plain",
    `args=(); for a; do case "$a" in --use-angle=*|--enable-gpu|--ignore-gpu-blocklist|--enable-unsafe-swiftshader|--disable-gpu-rasterization|--disable-accelerated-2d-canvas|--disable-gpu-compositing) ;; *) args+=("$a");; esac; done`,
  );

const CANVAS = `<canvas id="c" width="64" height="32" style="position:absolute;left:0;top:0"></canvas>`;
/** Clears the left half green, and leaves the right clear. */
const WEBGL = `${CANVAS}<script>
  const gl = c.getContext("webgl2", { preserveDrawingBuffer: true });
  mockingbird.audio = [gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)];
  mockingbird.draw = () => {
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 32, 32); gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  };
</script>`;
/** The same with WebGPU: a triangle over the left half. */
const SETUP = `async (canvas) => {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "premultiplied" });
  const module = device.createShaderModule({ code: "@vertex fn v(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { let p = array(vec2f(-1, -9), vec2f(-1, 9), vec2f(0, -9), vec2f(-1, 9), vec2f(0, 9), vec2f(0, -9)); return vec4f(p[i], 0, 1); } @fragment fn f() -> @location(0) vec4f { return vec4f(0, 1, 0, 1); }" });
  const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
  return async () => {
    const e = device.createCommandEncoder();
    const pass = e.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(pipeline); pass.draw(6); pass.end();
    device.queue.submit([e.finish()]);
    await device.queue.onSubmittedWorkDone();
  };
}`;
const WEBGPU = {
  "as it loads": `<script type="module">mockingbird.draw = await (${SETUP})(c);</script>`,
  "after a module's own slow await": `<script type="module">await new Promise((r) => setTimeout(r, 500)); mockingbird.draw = await (${SETUP})(c);</script>`,
  "in a frame": `<script>let paint; mockingbird.draw = async (t) => { if (t < 0.2) return; paint ??= await (${SETUP})(c); await paint(); };</script>`,
};

/** Kills the GPU process of the Chrome this process started, once frame 2 is out. */
const killGpu = () => {
  let killed = false;
  return (done: number) => {
    if (done < 2 || killed) return;
    killed = true;
    const listed = Bun.spawnSync(["ps", "-axo", "pid=,ppid=,command="]).stdout.toString();
    const rows = listed.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l) ?? []);
    const mine = rows.filter((r) => Number(r[2]) === process.pid).map((r) => r[1]);
    const gpu = rows.filter((r) => mine.includes(r[2]) && r[3]?.includes("--type=gpu-process"));
    expect(gpu).toHaveLength(1);
    process.kill(Number(gpu[0]?.[1]), "SIGKILL");
  };
};

// The GPU is a Mac's: elsewhere Chrome starts as it always has.
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform !== "darwin")(
  "pages on the GPU (integration)",
  () => {
    test("a WebGL page is drawn on the GPU, and without one in software (#984)", async () => {
      const path = page("webgl", WEBGL);
      const out = join(dir, "webgl.mov");
      for (const [program, renderer] of [
        [chrome(), "Metal"],
        [noGpu(), "SwiftShader"],
      ] as const) {
        let drawnBy: unknown;
        const onLoad = ({ audio }: { audio: unknown }) => {
          drawnBy = audio;
        };
        await renderHtml(path, { ...size, chrome: program, out, alpha: true, onLoad });
        expect(String(drawnBy)).toContain(renderer);
        const [first] = frames(out);
        expect([at(first, 10), at(first, 50)[3]]).toEqual([[0, 1, 0, 1], 0]);
      }
    }, 60_000);

    test.each(Object.entries(WEBGPU))(
      "a page that first asks for WebGPU %s draws, its clear parts too (#984)",
      async (when, script) => {
        const out = join(dir, "webgpu.mov");
        const path = page(`webgpu ${when}`, CANVAS + script);
        expect(await renderHtml(path, { ...size, chrome: chrome(), out, alpha: true })).toBe(8);
        const last = frames(out).at(-1);
        expect([at(last, 10), at(last, 50)[3]]).toEqual([[0, 1, 0, 1], 0]);
      },
      60_000,
    );

    test("CSS and a 2D canvas keep the bytes they had without the GPU", async () => {
      const path = page(
        "flat",
        `${CANVAS}<style>div{position:absolute;inset:4px 20px;border-radius:9px;background:linear-gradient(30deg,#f06,#06f);
         box-shadow:0 3px 9px #000;mix-blend-mode:multiply;animation:a 1s both} @keyframes a{to{transform:rotate(33deg) scale(1.3);filter:blur(2px)}}</style><div>Hi</div>
         <script>const x = c.getContext("2d"); mockingbird.draw = (t) => { x.reset(); x.shadowBlur = 5; x.shadowColor = "#0f0"; x.fillStyle = "#fc0"; x.rotate(t / 3); x.font = "21px serif"; x.fillText("Luna", 3.3, 19.7); };</script>`,
      );
      const [now, before] = [join(dir, "now.mov"), join(dir, "before.mov")];
      await renderHtml(path, { ...size, chrome: chrome(), out: now, alpha: true });
      await renderHtml(path, { ...size, chrome: plain(), out: before, alpha: true });
      expect(frames(now)).toEqual(frames(before));
    }, 60_000);

    test.each([
      ["WebGL", WEBGL],
      ["WebGPU", CANVAS + WEBGPU["as it loads"]],
    ])(
      "a %s page whose GPU dies fails and says why, and saves nothing",
      async (name, html) => {
        const out = join(dir, "dead.mp4");
        const draw = renderHtml(page(`dead ${name}`, html), {
          ...{ ...size, duration: 6, chrome: chrome(), out },
          onFrame: killGpu(),
        });
        await expect(draw).rejects.toThrow("the GPU gave up on this page while it drew");
        expect(existsSync(out)).toBe(false);
      },
      60_000,
    );

    test("a page with more canvases than Chrome keeps fails too when the GPU dies (#984)", async () => {
      const path = page(
        "seventeen",
        `${CANVAS}<script>
          const x = c.getContext("2d");
          const all = Array.from({ length: 20 }, () => { const o = document.createElement("canvas"); return o.getContext("webgl2", { preserveDrawingBuffer: true }); });
          mockingbird.draw = (t) => { const gl = all.at(-1); gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); x.reset(); x.drawImage(gl.canvas, 0, 0, 40, 32); };
        </script>`,
      );
      const options = { ...size, chrome: chrome(), out: join(dir, "seventeen.mov"), alpha: true };
      await renderHtml(path, options);
      expect(at(frames(options.out).at(-1), 10)).toEqual([0, 1, 0, 1]);
      const draw = renderHtml(path, { ...options, duration: 6, onFrame: killGpu() });
      await expect(draw).rejects.toThrow("the GPU gave up on this page while it drew");
    }, 60_000);

    test("a WebGPU canvas in an iframe draws (#984)", async () => {
      page("inner", `${CANVAS}<script type="module">await (await (${SETUP})(c))();</script>`);
      const path = page(
        "outer",
        `<iframe src="inner.html" style="border:0;width:64px;height:32px"></iframe>`,
      );
      const out = join(dir, "outer.mov");
      await renderHtml(path, { ...size, chrome: chrome(), out, alpha: true });
      expect(at(frames(out).at(-1), 10)).toEqual([0, 1, 0, 1]);
    }, 60_000);

    test("a page without 3D goes on when the GPU dies", async () => {
      const draws = page("flat dead", `<div style="height:32px;background:#0f0"></div>`);
      const out = join(dir, "flat-dead.mov");
      const options = { ...size, duration: 4, chrome: chrome(), out, alpha: true };
      expect(await renderHtml(draws, { ...options, onFrame: killGpu() })).toBe(40);
      expect(at(frames(out).at(-1), 10)).toEqual([0, 1, 0, 1]);
    }, 60_000);

    test("a page that draws in a worker is warned that its picture comes late", async () => {
      const path = page("worker", `${CANVAS}<script>c.transferControlToOffscreen();</script>`);
      const said: string[] = [];
      const options = { ...size, chrome: chrome(), out: join(dir, "worker.mp4") };
      await renderHtml(path, { ...options, onWarning: (w) => said.push(w) });
      expect(said).toContainEqual(expect.stringContaining("handed a canvas to a worker"));
    }, 60_000);

    test("a page may let its WebGL canvases go, one after another", async () => {
      const path = page(
        "many",
        `${CANVAS}<script>
          const x = c.getContext("2d");
          const kept = [];
          const small = () => { const o = document.createElement("canvas"); const gl = o.getContext("webgl"); gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); x.drawImage(o, 0, 0, 64, 32); kept.push(o); return gl; };
          small().getExtension("WEBGL_lose_context").loseContext();
          mockingbird.draw = () => { x.reset(); for (let i = 0; i < 3; i++) small(); };
        </script>`,
      );
      const out = join(dir, "many.mov");
      await renderHtml(path, { ...size, chrome: chrome(), out, alpha: true, tabs: 2 });
      expect(at(frames(out).at(-1), 10)).toEqual([0, 1, 0, 1]);
    }, 60_000);
  },
);
