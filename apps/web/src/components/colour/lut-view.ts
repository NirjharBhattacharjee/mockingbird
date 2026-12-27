import type { Area } from "@mockingbird/wire";
import type { View } from "@/lib/framing";

const VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = vec2(p.x + 1.0, 1.0 - p.y) / 2.0;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// A .cube's points sit on the texels' centres: 0 and 1 land on the first and last, as lut3d reads them.
const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D frame;
uniform sampler3D lut;
uniform float size;
uniform mat4 fix;
uniform vec4 box[2];
uniform vec4 crop[2];
uniform vec3 around;
in vec2 uv;
out vec4 colour;
void main() {
  // Which view of the source this point of the render is in, and where in the source that is.
  int i = uv.y >= box[1].y ? 1 : 0;
  vec2 in_box = (uv - box[i].xy) / box[i].zw;
  // Round a picture that doesn't fill the render, its own colour, not the grade's.
  if (in_box != clamp(in_box, 0.0, 1.0)) { colour = vec4(around, 1.0); return; }
  vec2 at = crop[i].xy + in_box * crop[i].zw;
  vec3 c = clamp((fix * vec4(texture(frame, at).rgb, 1.0)).rgb, 0.0, 1.0);
  colour = vec4(texture(lut, c * ((size - 1.0) / size) + 0.5 / size).rgb, 1.0);
}`;

/**
 * A `.cube`'s text as its size and points, red changing fastest, as a 3D texture takes them.
 * The engine's `parseCube` (packages/grade/src/bake.ts) is the original; the page can't
 * import it, as that file writes files.
 */
export function parseCube(text: string): { size: number; data: Float32Array } {
  const size = Number(text.match(/^LUT_3D_SIZE\s+(\d+)/m)?.[1]);
  const rows = text.split("\n").filter((l) => /^\s*[-\d.]/.test(l));
  const data = new Float32Array(rows.flatMap((l) => l.trim().split(/\s+/).map(Number)));
  if (!(size >= 2) || data.length !== size ** 3 * 3) throw new Error("not a 3D .cube");
  return { size, data };
}

export type LutView = {
  lut(l: { size: number; data: Float32Array }): void;
  /** The 4×4 matrix (`fixFor`'s) applied to the frame's RGB before the LUT; none to start with. */
  fix(m: number[]): void;
  /**
   * Draws `video`'s current frame through the LUT; false when there's no LUT or frame yet.
   * With `views` the canvas takes `shape` (width over height) and shows each view's crop in its box.
   */
  draw(video: HTMLVideoElement, views?: View[], shape?: number): boolean;
  close(): void;
};

/** A WebGL2 view on `canvas` that draws a video through a 3D LUT, read trilinearly; none without WebGL2. */
export function lutView(canvas: HTMLCanvasElement): LutView | undefined {
  // Kept after drawing, so the frame can be read back off the canvas (the page test does).
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, alpha: false });
  if (!gl) return;
  const lose = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  const program = gl.createProgram();
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const s = gl.createShader(type);
    if (!s) return void lose();
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.bindAttribLocation(program, 0, "p");
  gl.linkProgram(program);
  // A shader that didn't compile fails the link too.
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return void lose();
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's, not a React hook.
  gl.useProgram(program);
  // One triangle over the whole canvas.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  for (const [unit, target] of [
    [0, gl.TEXTURE_2D],
    [1, gl.TEXTURE_3D],
  ] as const) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, gl.createTexture());
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
      gl.texParameteri(target, wrap, gl.CLAMP_TO_EDGE);
    }
  }
  gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "lut"), 1);
  const size = gl.getUniformLocation(program, "size");
  const where = (n: string) => gl.getUniformLocation(program, n);
  const [box, crop] = [where("box"), where("crop")];
  gl.uniformMatrix4fv(where("fix"), false, IDENTITY);
  let has = false;
  return {
    lut({ size: n, data }) {
      gl.activeTexture(gl.TEXTURE1);
      // Half floats filter linearly in every WebGL2; full floats need an extension.
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, n, n, n, 0, gl.RGB, gl.FLOAT, data);
      gl.uniform1f(size, n);
      has = true;
    },
    fix: (m) => gl.uniformMatrix4fv(where("fix"), false, m),
    draw(video, views, shape) {
      const { videoWidth: vw, videoHeight: vh } = video;
      if (!has || gl.isContextLost() || video.readyState < 2 || !vw || !vh) return false;
      // No more than 1080 on its short side: without a GPU, 4K is too slow to draw as it plays.
      const k = Math.min(1, 1080 / Math.min(vw, vh));
      const h = Math.round(vh * k);
      const w = views && shape ? Math.max(1, Math.round(h * shape)) : Math.round(vw * k);
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      const all = views?.length ? views : [{ box: ONE, crop: ONE }];
      // A second view past the bottom when there's one: never picked.
      const [a, b = { box: { ...ONE, y: 2 }, crop: ONE }] = all as [View, View?];
      const v4 = (r: Area) => [r.x, r.y, r.w, r.h];
      gl.uniform4fv(box, [...v4(a.box), ...v4(b.box)]);
      gl.uniform4fv(crop, [...v4(a.crop), ...v4(b.crop)]);
      const hex = Number.parseInt((a.around ?? "#000000").slice(1), 16);
      gl.uniform3f(where("around"), (hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
    close: () => void lose(),
  };
}

const ONE: Area = { x: 0, y: 0, w: 1, h: 1 };
/** The matrix that leaves a frame as it is. */
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
