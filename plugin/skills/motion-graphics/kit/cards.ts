// The cards that fill the frame: the chapter card.

import type { atmosphere } from "./atmosphere.ts";
import type { Core } from "./core.ts";
import { alpha, clamp, easeIn, expo, type Line } from "./math.ts";
import { beneath } from "./page.ts";
import type { type } from "./type.ts";

export function cards(
  { ctx, t, W, H, u, T, layer, fade }: Core,
  { backdrop, bokeh, vignette }: ReturnType<typeof atmosphere>,
  { kicker, title }: ReturnType<typeof type>,
  /** `backdrop` as drawn on another canvas, for what goes under a card. */
  backdropOn: (c: any) => (o: { grid: boolean }) => void,
) {
  /**
   * A chapter card over the whole frame: the backdrop, a huge outlined number
   * with a gradient stroke, a kicker and a title that blur in; it leaves by
   * zooming through the camera.
   */
  function chapter({
    num,
    label = "Chapter",
    title: text,
    at,
    out,
    alone,
  }: {
    num: string;
    label?: string;
    title: Line[];
    at: number;
    out: number;
    alone?: boolean;
  }) {
    if (t < at || t > out + 0.5) return;
    const leave = t > out ? easeIn((t - out) / 0.5) : 0;
    layer(() => {
      fade(1 - leave);
      // It leaves by flying through the camera.
      const z = 1 + leave * 1.8;
      ctx.translate(W / 2, H / 2);
      ctx.scale(z, z);
      ctx.translate(-W / 2, -H / 2);
      backdrop({ grid: true });
      bokeh({ count: 18, opacity: 0.35 });
      const big = Math.min(W, H) * 0.5;
      const cy = H * 0.4;
      layer(() => {
        const s = 1 + 0.06 * clamp((t - at) / (out - at));
        ctx.translate(W / 2, cy);
        ctx.scale(s, s);
        // A variable font's contours overlap, which an outline shows; Archivo Black is static.
        ctx.font = `400 ${Math.round(big)}px "Archivo Black", "Noto Color Emoji"`;
        ctx.lineJoin = "round";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const g = ctx.createLinearGradient(-big / 2, -big / 2, big / 2, big / 2);
        g.addColorStop(0, alpha(T.accent, 0.95));
        g.addColorStop(1, alpha(T.accent2, 0.15));
        ctx.strokeStyle = g;
        ctx.lineWidth = 4 * u;
        fade(expo((t - at) / 0.8));
        ctx.strokeText(num, 0, 0);
      });
      const below = cy + big * 0.45 + 60 * u;
      kicker({ text: `${label} ${num}`, at: at + 0.15, y: below });
      title({
        lines: text,
        at: at + 0.25,
        x: W / 2,
        y: below + 110 * u,
        size: 96,
        style: "blur",
        gradient: true,
      });
      vignette(0.5);
    });
    if (leave > 0 && alone) beneath(ctx, (c) => backdropOn(c)({ grid: true }));
  }

  return { chapter };
}
