// Light (#275): shadows, edges and sweeps that all agree on where the theme's light is.

import type { Core } from "./core.ts";

export type Light = ReturnType<typeof light>;

export function light({ ctx, t, W, H, u, T, layer }: Core) {
  /** Which way the light travels across the frame, as a unit vector (canvas y points down). */
  const rad = ((T.light ?? 90) * Math.PI) / 180;
  const beam = { x: -Math.cos(rad), y: Math.sin(rad) };

  /** A drop shadow `distance` units long, falling away from the theme's light. */
  const drop = (distance: number, blur = distance * 2.5, color = "rgba(0,0,0,0.45)") => {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur * u;
    ctx.shadowOffsetX = beam.x * distance * u;
    ctx.shadowOffsetY = beam.y * distance * u;
  };

  /**
   * A thin highlight on the edge of a rounded box that faces the light,
   * fading toward the far side, as the light catches its rim.
   */
  function rim(x: number, y: number, w: number, h: number, r = 24 * u, strength = 0.55) {
    layer(() => {
      const [cx, cy] = [x + w / 2, y + h / 2];
      const reach = (Math.abs(beam.x) * w + Math.abs(beam.y) * h) / 2;
      const g = ctx.createLinearGradient(
        cx - beam.x * reach,
        cy - beam.y * reach,
        cx + beam.x * reach,
        cy + beam.y * reach,
      );
      g.addColorStop(0, `rgba(255,255,255,${strength})`);
      g.addColorStop(0.45, "rgba(255,255,255,0)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.stroke();
    });
  }

  /** A band of light crossing the frame along the light's direction, from `at` for `dur` seconds. */
  function sweep(at: number, dur = 1.1, strength = 0.35) {
    const p = (t - at) / dur;
    if (p <= 0 || p >= 1) return;
    layer(() => {
      const span = Math.hypot(W, H);
      const pos = (p * 1.4 - 0.2) * span;
      const [x0, y0] = [W / 2 - (beam.x * span) / 2, H / 2 - (beam.y * span) / 2];
      const g = ctx.createLinearGradient(
        x0 + beam.x * (pos - 120 * u),
        y0 + beam.y * (pos - 120 * u),
        x0 + beam.x * (pos + 120 * u),
        y0 + beam.y * (pos + 120 * u),
      );
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${strength * Math.sin(Math.PI * p)})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    });
  }

  return { drop, rim, sweep };
}
