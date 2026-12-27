import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { findChrome } from "../src/install/chrome.ts";
import { renderProject } from "../src/render/project.ts";

/** A shader that swaps the footage's red and blue in the left half, and leaves the right half clear. */
const SHADER = `<body style="margin:0"><script>
  const m = mockingbird;
  m.drawVideo = true;
  const canvas = document.body.appendChild(document.createElement("canvas"));
  [canvas.width, canvas.height] = [m.width, m.height];
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
  const program = gl.createProgram();
  for (const [type, code] of [
    [gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main() { uv = vec2(p.x, 1.0 - p.y); gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }"],
    [gl.FRAGMENT_SHADER, "precision highp float; varying vec2 uv; uniform sampler2D v; void main() { gl_FragColor = uv.x < 0.5 ? vec4(texture2D(v, uv).bgr, 1) : vec4(0); }"],
  ]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, code);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  m.draw = () => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, m.video);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
</script></body>`;

/** A page of the kit's, with nothing but a green square: it never asks for the footage. */
const KIT = `<body style="margin:0"><script type="module">import { page } from "KIT";
  page((ctx) => { ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, 40, 40); });</script></body>`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || !findChrome())(
  "a page that draws the footage under it, in a project (integration)",
  () => {
    let dir = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const ffmpeg = (...args: string[]) => {
      const run = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      return run.stdout;
    };
    /** Footage whose red goes up by 40 a second and whose blue stays, so a colour says which frame it is. */
    const footage = (name: string, blue: number) => {
      const file = join(dir, name);
      ffmpeg(
        ...["-f", "lavfi", "-i", "nullsrc=s=320x180:r=30:d=6,format=gbrp"],
        ...["-vf", `geq=r='20+40*T':g=60:b=${blue},scale=out_color_matrix=bt709,format=yuv420p`],
        ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
        ...["-crf", "8", file],
      );
      return file;
    };
    /** `file`'s colour at frame `n`, `x` across. */
    const pixel = (file: string, n: number, x: number) => [
      ...ffmpeg(
        ...["-i", file, "-vf", `trim=start_frame=${n},crop=8:8:${x}:120,scale=1:1:flags=area`],
        ...["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      ),
    ];
    const near = (got: number[], want: number[]) => {
      for (const [i, v] of want.entries())
        expect(Math.abs((got[i] as number) - v), `${got} is not ${want}`).toBeLessThanOrEqual(5);
    };
    const [LEFT, RIGHT] = [80, 240];

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-draw-video-"));
      const home = join(dir, "home");
      mkdirSync(home);
      for (const d of ["bin", "models", "fonts"]) {
        const real = join(homedir(), ".mockingbird", d);
        if (existsSync(real)) symlinkSync(real, join(home, d));
      }
      process.env.MOCKINGBIRD_HOME = home;
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      rmSync(dir, { recursive: true, force: true });
    });

    test("a shader changes one clip, which can still be trimmed, and is drawn again only for a change (#978)", async () => {
      const [one, two] = [footage("one.mp4", 120), footage("two.mp4", 220)];
      const video = join(dir, "video");
      mkdirSync(video);
      writeFileSync(join(video, "swap.html"), SHADER);
      const project = join(video, "edit.json");
      edit(project, [
        { op: "add", type: "clip", id: "c1", path: one, from: 0, to: 2 },
        { op: "add", type: "clip", id: "c2", path: two, from: 1, to: 4 },
        { op: "add", type: "insert", path: join(video, "swap.html"), clip: "c2", from: 0, to: 3 },
        { op: "set", look: { skipped: true } },
      ]);
      const render = async (name: string) => {
        const said: string[] = [];
        const out = join(dir, name);
        await renderProject(project, (m) => said.push(m), out);
        return { out, said: said.join("\n") };
      };
      const red = (file: string, n: number) => pixel(file, n, LEFT)[0] as number;

      const first = await render("first.mp4");
      expect(first.said).toContain("rendering the footage under it");
      // The first clip is as it was, up to its last frame.
      near(pixel(first.out, 59, LEFT), pixel(one, 59, LEFT));
      // Each frame of the second has its own picture, red and blue swapped on the left alone.
      for (const n of [0, 45, 89]) {
        const [r = 0, g = 0, b = 0] = pixel(two, 30 + n, LEFT);
        near(pixel(first.out, 60 + n, LEFT), [b, g, r]);
        near(pixel(first.out, 60 + n, RIGHT), [r, g, b]);
      }

      const again = await render("again.mp4");
      expect(again.said).toContain("swap.html: reusing the overlay");
      expect(again.said).not.toContain("rendering");

      // Trimmed at both ends: the page starts part way in, over the frames it's over now.
      edit(project, [{ op: "trim", id: "c2", from: 2, to: 3.5 }]);
      const trimmed = await render("trimmed.mp4");
      expect(red(trimmed.out, 60)).toBeGreaterThan(200);
      for (const n of [0, 44]) {
        const [r = 0, g = 0, b = 0] = pixel(two, 60 + n, LEFT);
        near(pixel(trimmed.out, 60 + n, LEFT), [b, g, r]);
        near(pixel(trimmed.out, 60 + n, RIGHT), [r, g, b]);
      }
    }, 240_000);

    test("a kit page that doesn't ask for the footage stays see-through (#978)", async () => {
      const clip = footage("under.mp4", 200);
      const video = join(dir, "kit");
      mkdirSync(video);
      writeFileSync(join(video, "card.html"), KIT);
      const project = join(video, "edit.json");
      edit(project, [
        { op: "add", type: "clip", id: "c1", path: clip, from: 0, to: 1 },
        { op: "add", type: "insert", path: join(video, "card.html"), clip: "c1", from: 0, to: 1 },
        { op: "set", look: { skipped: true } },
      ]);
      const said: string[] = [];
      const out = join(dir, "kit.mp4");
      await renderProject(project, (m) => said.push(m), out);
      expect(said.join("\n")).not.toContain("the footage under it");
      near(pixel(out, 15, LEFT), pixel(clip, 15, LEFT));
    }, 120_000);
  },
);
