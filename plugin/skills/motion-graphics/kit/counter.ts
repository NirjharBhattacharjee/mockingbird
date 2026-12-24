// The kit's counter: a number that counts up without wobbling.

import { type Core, canvasLike } from "./core.ts";
import { alpha, expo, lerp, presence, spring } from "./math.ts";

export function counting({ ctx, t, W, H, u, T, font, layer, fade }: Core) {
  /**
   * A number that counts up with the expo curve. Every digit takes the width
   * of the widest one, so the number doesn't wobble as it counts.
   */
  function counter({
    at,
    dur = 1.4,
    from = 0,
    to,
    x = W / 2,
    y = H / 2,
    size = 180,
    prefix = "",
    suffix = "",
    decimals = 0,
    group = true,
    out = Infinity,
    color = T.ink,
  }: {
    at: number;
    dur?: number;
    from?: number;
    to: number;
    x?: number;
    y?: number;
    size?: number;
    prefix?: string;
    suffix?: string;
    decimals?: number;
    group?: boolean;
    out?: number;
    color?: string;
  }) {
    const a = presence(t, at, out, 0.3, 0.3);
    if (!a) return;
    const v = lerp(from, to, expo((t - at) / dur));
    const text =
      prefix +
      v.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        useGrouping: group,
      }) +
      suffix;
    layer(() => {
      fade(a);
      ctx.font = font(size, 800, T.display);
      const cell = Math.max(...[..."0123456789"].map((d) => ctx.measureText(d).width));
      let width = 0;
      const pieces = text.split(/(\d)/).map((s) => {
        const own = ctx.measureText(s).width;
        const w = /^\d$/.test(s) ? cell : own;
        width += w;
        return { s, x: width - w + (w - own) / 2 };
      });
      const pop = spring(t, { from: 0.85, to: 1, start: at, stiffness: 180, damping: 14 });
      ctx.translate(x, y);
      ctx.scale(pop, pop);
      // The digits go on a canvas of their own, laid down as one picture with one glow: drawn
      // here one at a time, each would put its glow over the digit before it.
      const c = canvasLike(W, H, 11);
      const c2 = c.getContext("2d");
      c2.reset();
      c2.setTransform(ctx.getTransform());
      c2.font = ctx.font;
      c2.textBaseline = "middle";
      const g = c2.createLinearGradient(0, -size * u * 0.5, 0, size * u * 0.5);
      g.addColorStop(0, color);
      g.addColorStop(1, alpha(T.accent, 1));
      c2.fillStyle = g;
      for (const { s, x } of pieces) if (s) c2.fillText(s, x - width / 2, 0);
      // Only the part with the number on it: Chrome blurs all of what it lays down with a glow, and
      // the whole frame took six times as long. Room is left for tall letters and slanted ends.
      const { a: ma, b: mb, c: mc, d: md, e, f } = ctx.getTransform();
      const [hw, hh] = [width / 2 + size * u * 0.25, size * u];
      const [ex, ey] = [
        Math.abs(ma) * hw + Math.abs(mc) * hh,
        Math.abs(mb) * hw + Math.abs(md) * hh,
      ];
      const [left, top] = [Math.max(0, Math.floor(e - ex)), Math.max(0, Math.floor(f - ey))];
      const w = Math.min(W, Math.ceil(e + ex)) - left;
      const h = Math.min(H, Math.ceil(f + ey)) - top;
      if (w <= 0 || h <= 0) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.shadowColor = alpha(T.accent, 0.55);
      ctx.shadowBlur = 50 * u;
      ctx.drawImage(c, left, top, w, h, left, top, w, h);
    });
  }

  return { counter };
}
