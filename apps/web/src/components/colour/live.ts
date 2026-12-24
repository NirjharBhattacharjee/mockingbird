import type { Area, Grade, SourceTags, Timeline } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { clipAt } from "@/lib/clip-at";
import type { View } from "@/lib/framing";
import { changed } from "@/lib/grade";
import { fixFor, follows } from "./decode.ts";

/**
 * The colour tab's live view (docs/COLOUR.md §11): while the video plays, the
 * clip under the playhead plays from its own file through the engine's own
 * baked LUT (`GET /api/lut`), in a WebGL2 shader on a canvas over the player.
 * Only the LUT: grain, halation, masks and anything else spatial show in the
 * engine's still, which stays the reference while paused. The frame is first
 * turned from this browser's decode into the engine's (`decode.ts`, #639).
 * Without WebGL2, or a file the browser can't play, nothing is drawn and the
 * player is as it was.
 */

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
in vec2 uv;
out vec4 colour;
void main() {
  // Which view of the source this point of the render is in, and where in the source that is.
  int i = uv.y >= box[1].y ? 1 : 0;
  vec2 at = crop[i].xy + (uv - box[i].xy) / box[i].zw * crop[i].zw;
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
      const { videoWidth: vw, videoHeight: h } = video;
      if (!has || video.readyState < 2 || !vw || !h) return false;
      const w = views && shape ? Math.max(1, Math.round(h * shape)) : vw;
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      const all = views?.length ? views : [{ box: ONE, crop: ONE }];
      // A second view past the bottom when there's one: never picked.
      const [a, b = { box: { ...ONE, y: 2 }, crop: ONE }] = all as [View, View?];
      const v4 = (r: Area) => [r.x, r.y, r.w, r.h];
      gl.uniform4fv(box, [...v4(a.box), ...v4(b.box)]);
      gl.uniform4fv(crop, [...v4(a.crop), ...v4(b.crop)]);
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
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A clip's still address (`Bar.still`) as the address of its whole file; none for a still not the engine's. */
const sourceOf = (still: string) => {
  const url = new URL(still, location.origin);
  if (url.origin !== location.origin || !url.pathname.endsWith("/still")) return;
  url.pathname = url.pathname.replace(/\/still$/, "/source");
  url.searchParams.delete("t");
  return url.pathname + url.search;
};

type State = {
  view?: LutView;
  video?: HTMLVideoElement;
  /** The LUT drawn with, the one on its way, and the newest asked for. */
  shown?: string;
  out?: boolean;
  next?: string;
  /** The file's time of the frame last presented, where the browser says (`requestVideoFrameCallback`). */
  media?: number;
};

/**
 * The live view of `tl` at `time` with `grade` (the colour tab's, unsaved
 * moves included): the canvas to put over the player while `on`, and `ready`
 * once a frame is drawn through a LUT. While `playing` the clip's file plays muted,
 * kept within a quarter second of the player; paused, it's at the moment
 * under the playhead. No grade (the colour tab is closed), nothing runs.
 * Under an insert that fills the frame it isn't `ready`: the render shows the
 * insert, where the live view would show the clip under it.
 */
export function useLive(
  tl: Timeline | undefined,
  time: number,
  grade: Grade | undefined,
  playing: boolean,
  viewsAt?: (at: number, src: number) => View[] | undefined,
  shape?: number,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const s = useRef<State>({});
  /** The render's framing at a moment of the clip's file, from the last render; `draw` reads it each frame. */
  const place = useRef<(video: HTMLVideoElement) => View[] | undefined>(undefined);
  const shapeOf = useRef(shape);
  shapeOf.current = shape;
  const [ready, setReady] = useState(false);
  const clip = tl && clipAt(tl.clips, time);
  const source = grade && clip?.still ? sourceOf(clip.still) : undefined;
  const covered = tl?.inserts.some((i) => !i.box && time >= i.start && time < i.start + i.length);
  // Nothing to play, no canvas and no WebGL: a clip with no file of the engine's, or the tab shut.
  const on = !!source;
  const at = clip ? Math.max(0, (clip.from ?? 0) + (time - clip.start) * (clip.speed ?? 1)) : 0;
  const input = grade?.input;
  const lut = grade && `/api/lut?grade=${encodeURIComponent(JSON.stringify(changed(grade)))}`;
  // The file's time back to the timeline's, so a move is where the render has it at that
  // frame, held before the next clip starts (in a transition, before this one ends).
  place.current = (v) => {
    if (!clip || !v.videoHeight) return;
    const t =
      clip.start + ((s.current.media ?? v.currentTime) - (clip.from ?? 0)) / (clip.speed ?? 1);
    const next = tl?.clips[tl.clips.indexOf(clip) + 1];
    const end = Math.min(clip.start + clip.length, next?.start ?? Number.POSITIVE_INFINITY);
    const moment = Math.min(Math.max(t, clip.start), end - 1e-3);
    return viewsAt?.(moment, v.videoWidth / v.videoHeight);
  };

  const draw = () => {
    const { view, video, shown } = s.current;
    const c = canvas.current;
    // Mid-seek `currentTime` is already the target but the frame isn't: `seeked` draws it.
    if (!view || !video || !c || video.seeking) return;
    if (!view.draw(video, place.current?.(video), shapeOf.current)) return;
    // `currentTime` runs a frame or two ahead of what `texImage2D` takes while it plays.
    c.dataset.at = (s.current.media ?? video.currentTime).toFixed(2);
    c.dataset.lut = shown;
    setReady(true);
  };

  // The view and the clip's video, made once the canvas is there and dropped with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once while on; `draw` reads refs.
  useEffect(() => {
    const c = canvas.current;
    if (!on || !c) return;
    const view = lutView(c);
    if (!view) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    for (const ev of ["loadeddata", "seeked"]) video.addEventListener(ev, draw);
    // A seek's frame can be presented before `seeked` or after it: only what's presented after
    // this counts, and until it is, `currentTime` (paused, exact to within the frame) stands in.
    // A new file (`loadstart`) starts over the same way: the old file's last time isn't this one's.
    s.current = { view, video };
    const st = s.current;
    for (const ev of ["loadstart", "seeking"]) {
      video.addEventListener(ev, () => {
        st.media = undefined;
      });
    }
    video.addEventListener("error", () => setReady(false));
    let next = 0;
    const track = (_now: number, m: VideoFrameCallbackMetadata) => {
      st.media = m.mediaTime;
      // Paused, nothing else draws a frame once it's presented: a seek's, at its own time.
      if (video.paused) draw();
      next = video.requestVideoFrameCallback(track);
    };
    next = video.requestVideoFrameCallback?.(track) ?? 0;
    // Every frame while it plays, and only then.
    let frame = 0;
    const tick = () => {
      draw();
      frame = video.paused ? 0 : requestAnimationFrame(tick);
    };
    video.addEventListener("play", () => {
      if (!frame) frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      video.cancelVideoFrameCallback?.(next);
      video.removeAttribute("src");
      video.load();
      view.close();
      s.current = {};
      setReady(false);
    };
  }, [on]);

  // The clip's file, and where in it.
  useEffect(() => {
    const v = s.current.video;
    if (!v || !source) return;
    if (v.getAttribute("src") !== source) {
      setReady(false);
      v.src = source;
    }
    if (playing) {
      v.playbackRate = clip?.speed ?? 1;
      if (Math.abs(v.currentTime - at) > 0.25) v.currentTime = at;
      if (v.paused) v.play().catch(() => {});
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - at) > 0.01) v.currentTime = at;
    }
  });

  // The file's tags and what this browser does with them, once per file and input.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `draw` reads refs.
  useEffect(() => {
    const st = s.current;
    if (!st.view || !source || !input) return;
    // Until it's known the frame is drawn as the browser decodes it, as before #639.
    st.view.fix(IDENTITY);
    if (canvas.current) delete canvas.current.dataset.fixed;
    let gone = false;
    fetch(source.replace(/\/source\?/, "/tags?"), { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<SourceTags>) : Promise.reject()))
      .then(async (tags) => {
        const f = await follows();
        if (gone || s.current !== st || !st.view) return;
        st.view.fix(fixFor(f, tags, input));
        draw();
        // Frames drawn before this one weren't corrected for the file's tags.
        if (canvas.current) canvas.current.dataset.fixed = "";
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [source, input, on]);

  // The LUT, one request at a time and the newest next, so it never steps back to an older grade.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lut` stands for the grade.
  useEffect(() => {
    s.current.next = lut;
    const pump = () => {
      const st = s.current;
      const url = st.next;
      if (st.out || !url || url === st.shown || !st.view) return;
      st.out = true;
      fetch(url, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then((text) => {
          if (s.current !== st || !st.view) return;
          st.view.lut(parseCube(text));
          st.shown = url;
          draw();
        })
        // A grade the engine can't bake keeps the last LUT, and the still says what's wrong.
        .catch(() => {})
        .finally(() => {
          st.out = false;
          if (s.current === st) pump();
        });
    };
    pump();
  }, [lut, on]);

  return { canvas, ready: ready && !covered, on };
}
