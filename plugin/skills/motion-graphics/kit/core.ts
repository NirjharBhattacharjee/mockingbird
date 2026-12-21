// What every piece of the kit draws with: the canvas, the time, the unit, the
// theme, and the helpers that keep one piece's state out of the next. `kit()`
// makes one core per call and hands it to each module, so they all share the
// same stack of layers.

import type { Theme } from "./themes.ts";

/** Scratch canvases for defocus, snapshot and glitch, kept between frames rather than made for each. */
const SPARE: any[] = [];

/** Scratch canvas number `i`, at this size. Each effect keeps to its own numbers. */
export const canvasLike = (w: number, h: number, i: number) => {
  SPARE[i] ??= new OffscreenCanvas(1, 1);
  const c = SPARE[i];
  if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
  return c;
};

export type Core = ReturnType<typeof core>;

export function core(ctx: any, t: number, m: any, theme: Theme) {
  const W: number = m.width;
  const H: number = m.height;
  /** One unit: a pixel at 1080 on the short side. Every size is in units, so 1080x1920 and 1920x1080 both work. */
  const u = Math.min(W, H) / 1080;
  const T = theme;

  const font = (size: number, weight = 700, family = T.display, italic = false) =>
    `${italic ? "italic " : ""}${weight} ${Math.round(size * u)}px ${family}`;

  /**
   * The largest size, up to `size` units, at which `text` fits `width`
   * pixels, measured on the canvas in the font it'll be drawn in (#276).
   * Text widens in step with its size, so one measurement says.
   */
  const fit = (text: string, width: number, size: number, weight = 700, family = T.display) => {
    ctx.save();
    ctx.font = font(size, weight, family);
    const w = ctx.measureText(text).width;
    ctx.restore();
    return w <= width ? size : Math.max(1, (size * width) / w);
  };

  /** The alpha each open layer started with, so a fade inside one is a fraction of its parent's. */
  const alphas: number[] = [];
  /** Wrap a drawing so its state doesn't leak. */
  const layer = (draw: () => void) => {
    ctx.save();
    alphas.push(ctx.globalAlpha);
    try {
      draw();
    } finally {
      alphas.pop();
      ctx.restore();
    }
  };
  /** Set the alpha to `x` of what the enclosing layer started with: a card fading out takes its contents with it. */
  const fade = (x: number) => {
    ctx.globalAlpha = (alphas.at(-1) ?? 1) * x;
  };

  /**
   * Draw a shape blurred: drawn far off the canvas, only its shadow lands
   * here. Core Graphics blurs a shadow over the shape's own bounds, so this
   * costs a fraction of ctx.filter's blur, which works on the whole frame.
   */
  const soften = (draw: () => void, color: string, blur: number, a = 1) =>
    layer(() => {
      const far = (W + H) * 4;
      // A shadow's offset and blur ignore the transform, so move the shape in
      // canvas pixels too, and scale the blur with whatever scale is current.
      const m0 = ctx.getTransform();
      fade(a);
      ctx.shadowColor = color.startsWith("#") ? color : T.ink;
      ctx.shadowBlur = blur * 2 * Math.hypot(m0.a, m0.b);
      ctx.shadowOffsetX = far;
      ctx.shadowOffsetY = 0;
      ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e - far, m0.f);
      draw();
    });

  return { ctx, t, m, W, H, u, T, font, fit, layer, fade, soften };
}
