// The editor reel's effects (#255): the glitch and zoom blur over the whole
// frame, the hand-drawn scribble, and type built letter by letter.

import { noise } from "./camera.ts";
import { type Core, canvasLike } from "./core.ts";
import { clamp, direction, easeIn, graphemes, hash, type Pt, RTL, spring } from "./math.ts";
import { rtlWords } from "./rtl.ts";

/** The kit's `stroke`: draws the first `p` (0-1) of a path that is `length` long. */
type Stroke = (
  path: (c: any) => void,
  length: number,
  p: number,
  style?: { color?: string; width?: number; glow?: boolean },
) => void;

export function effects({ ctx, t, m, W, H, u, T, font, layer, fade }: Core, stroke: Stroke) {
  /** What's on the canvas so far, copied, for effects that move it around. */
  const snapshot = () => {
    const c = canvasLike(W, H, 9);
    const c2 = c.getContext("2d");
    c2.clearRect(0, 0, W, H);
    c2.drawImage(ctx.canvas, 0, 0);
    return c;
  };

  /**
   * A glitch over everything drawn so far, for `dur` seconds from `at`:
   * the red and blue split apart, and bands of the picture slide sideways.
   * Different every frame, the same every render.
   */
  function glitch(at: number, dur = 0.22, amount = 1) {
    const p = (t - at) / dur;
    if (p < 0 || p > 1) return;
    const k = amount * Math.sin(Math.PI * p);
    const shot = snapshot();
    const f = m.frame;
    layer(() => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      // The split: red shifted one way, green where it was, blue the other
      // way, added back together. With no shift that's the picture exactly.
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      for (const [dx, keep] of [
        [14 * u * k, "#FF0000"],
        [0, "#00FF00"],
        [-14 * u * k, "#0000FF"],
      ] as [number, string][]) {
        const c = canvasLike(W, H, 10);
        const c2 = c.getContext("2d");
        c2.globalCompositeOperation = "source-over";
        c2.clearRect(0, 0, W, H);
        c2.drawImage(shot, dx, 0);
        c2.globalCompositeOperation = "multiply";
        c2.fillStyle = keep;
        c2.fillRect(0, 0, W, H);
        c2.globalCompositeOperation = "destination-in";
        c2.drawImage(shot, dx, 0);
        ctx.drawImage(c, 0, 0);
      }
      // The slices: a few bands, each pulled sideways.
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      for (let i = 0; i < 7; i++) {
        if (hash(f * 13 + i) > 0.55) continue;
        const sy = hash(f * 7 + i * 3) * H;
        const sh = (0.02 + hash(f * 3 + i) * 0.07) * H;
        const dx = (hash(f * 5 + i * 11) - 0.5) * 120 * u * k;
        ctx.drawImage(shot, 0, sy, W, sh, dx, sy, W, sh);
      }
    });
  }

  /** A zoom blur over everything drawn so far, for a cut: larger, fainter copies from `at` for `dur` seconds. */
  function zoomBlur(at: number, dur = 0.16, amount = 1) {
    const p = (t - at) / dur;
    if (p < 0 || p > 1) return;
    const k = (1 - p) * amount;
    const shot = snapshot();
    layer(() => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let i = 1; i <= 4; i++) {
        const s = 1 + 0.045 * i * k;
        ctx.globalAlpha = 0.26 * k;
        ctx.drawImage(shot, (W - W * s) / 2, (H - H * s) / 2, W * s, H * s);
      }
    });
  }

  /**
   * A hand-drawn mark along `points` (pixels): drawn on over `dur` from
   * `at`, twice, a little off each time, the way a marker goes over a line.
   * `loop` closes it, for a circle round something.
   */
  function scribble({
    points,
    at,
    out = Infinity,
    dur = 0.5,
    color = T.accent,
    width = 7,
    loop = false,
    seed = 1,
  }: {
    points: Pt[];
    at: number;
    out?: number;
    dur?: number;
    color?: string;
    width?: number;
    loop?: boolean;
    seed?: number;
  }) {
    if (t < at || t > out + 0.3) return;
    const a = t > out ? 1 - (t - out) / 0.3 : 1;
    const pts = loop ? [...points, points[0] as Pt] : points;
    let length = 0;
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1] as Pt, pts[i] as Pt];
      length += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    layer(() => {
      fade(a);
      for (const pass of [0, 1]) {
        const jitter = (i: number, axis: number) => noise(i * 0.7 + pass * 5, seed + axis) * 5 * u;
        stroke(
          (c) => {
            for (const [i, [px, py]] of pts.entries()) {
              const [jx, jy] = [px + jitter(i, 0), py + jitter(i, 1)];
              i ? c.lineTo(jx, jy) : c.moveTo(jx, jy);
            }
          },
          length * 1.05,
          (t - at - pass * dur * 0.35) / dur,
          { color, width: width * (pass ? 0.6 : 1), glow: false },
        );
      }
    });
  }

  type Part = { x: number; w: number; draw?: (x: number, y: number) => void };
  /** `text` as what kinetic() moves: its letters, or its words in a script whose letters join or run right to left. */
  function split(text: string): { width: number; parts: Part[] } {
    if (RTL.test(text)) {
      const { width, words } = rtlWords(ctx, text);
      return { width, parts: words };
    }
    let width = 0;
    const parts = graphemes(text).map((ch): Part => {
      const w: number = ctx.measureText(ch).width;
      width += w;
      const draw = (x: number, y: number) => ctx.fillText(ch, x, y);
      return { x: width - w, w, draw: ch === " " ? undefined : draw };
    });
    return { width, parts };
  }

  /**
   * Kinetic type: `text` built letter by letter at (x, y), centred; Arabic,
   * Hebrew and the like word by word.
   * `scatter` flies the letters in from random places and turns; `type`
   * types them on with a cursor; `glitch` flickers each one in with a
   * colour split. Runs mix faces, as `title`'s lines do.
   */
  function kinetic({
    text,
    x = W / 2,
    y = H / 2,
    size = 120,
    at,
    out = Infinity,
    mode = "scatter" as "scatter" | "type" | "glitch",
    stagger = 0.035,
    color = T.ink,
    weight = 900,
    family = T.display,
    italic = false,
  }: {
    text: string;
    x?: number;
    y?: number;
    size?: number;
    at: number;
    out?: number;
    mode?: "scatter" | "type" | "glitch";
    stagger?: number;
    color?: string;
    weight?: number;
    family?: string;
    italic?: boolean;
  }) {
    if (t < at || t > out + 0.3) return;
    const leave = t > out ? easeIn((t - out) / 0.3) : 0;
    layer(() => {
      ctx.font = font(size, weight, family, italic);
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      const { width, parts } = split(text);
      const rtl = direction(text) === "rtl";
      parts.forEach(({ x: px, w: w0, draw }, i) => {
        const start = at + i * stagger;
        const lx = x - width / 2 + px;
        if (t < start || !draw) return;
        layer(() => {
          fade(1 - leave);
          ctx.fillStyle = color;
          if (mode === "type") {
            draw(lx, y);
            const last = Math.floor((t - at) / stagger) === i;
            // On the side the next one comes to, or where the line ends.
            const next = parts[i + 1];
            const left = next ? next.x < px : rtl;
            if (last && Math.floor(t * 4) % 2 === 0)
              ctx.fillRect(
                left ? lx - 10 * u : lx + w0 + 4 * u,
                y - size * 0.4 * u,
                6 * u,
                size * 0.8 * u,
              );
            return;
          }
          if (mode === "glitch") {
            const p = clamp((t - start) / 0.18);
            const on = p >= 1 || hash(m.frame * 7 + i) > 0.4;
            if (!on) return;
            const off = (1 - p) * 10 * u;
            for (const [dx, c] of [
              [-off, "#FF2E63"],
              [off, "#08D9D6"],
            ] as [number, string][]) {
              fade((1 - leave) * 0.8 * (1 - p));
              ctx.fillStyle = c;
              draw(lx + dx, y);
            }
            fade(1 - leave);
            ctx.fillStyle = color;
            draw(lx, y);
            return;
          }
          // scatter: from a random place and turn, on a spring.
          const p = spring(t, { start, stiffness: 160, damping: 15 });
          const fx = (hash(i * 3.1 + 1) - 0.5) * 900 * u;
          const fy = (hash(i * 5.7 + 2) - 0.5) * 700 * u;
          const fr = (hash(i * 9.3 + 3) - 0.5) * 2.4;
          ctx.translate(lx + w0 / 2 + fx * (1 - p), y + fy * (1 - p));
          ctx.rotate(fr * (1 - p));
          ctx.globalAlpha *= clamp(p * 2);
          draw(-w0 / 2, 0);
        });
      });
    });
  }

  return { glitch, zoomBlur, scribble, kinetic };
}
