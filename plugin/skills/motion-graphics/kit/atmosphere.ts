// Atmosphere: what goes behind and over a scene, such as backdrops, grain, light leaks and scrims.

import { GRAIN } from "../assets.ts";
import type { Core } from "./core.ts";
import { alpha, expo, hash, lerp, presence } from "./math.ts";
import { picture } from "./page.ts";

export function atmosphere({ ctx, t, m, W, H, u, T, layer, fade }: Core) {
  /** An animated gradient world: a base gradient and three soft lights drifting on slow orbits, plus an optional grid. */
  function backdrop({ drift = 1, grid = false, opacity = 1 } = {}) {
    layer(() => {
      fade(opacity);
      const base = ctx.createLinearGradient(0, 0, W, H);
      base.addColorStop(0, T.bg[0]);
      base.addColorStop(1, T.bg[1]);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = T.dark ? "screen" : "source-over";
      const R = Math.max(W, H);
      T.glows.forEach((c, i) => {
        const s = t * 0.13 * drift + i * 2.1;
        const x = W * (0.5 + 0.42 * Math.cos(s * (1 + i * 0.3)));
        const y = H * (0.5 + 0.38 * Math.sin(s * (0.8 + i * 0.25) + i));
        const r = R * (0.48 + 0.1 * Math.sin(s * 1.7 + i));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, alpha(c, T.glow));
        g.addColorStop(0.5, alpha(c, T.glow * 0.32));
        g.addColorStop(1, alpha(c, 0));
        ctx.fillStyle = g;
        // Only the glow's own square: a full-frame gradient costs twice as much.
        const x0 = Math.max(0, x - r);
        const y0 = Math.max(0, y - r);
        ctx.fillRect(x0, y0, Math.min(W, x + r) - x0, Math.min(H, y + r) - y0);
      });
      if (grid) {
        ctx.globalCompositeOperation = "source-over";
        const step = 90 * u;
        const off = (t * 12 * u * drift) % step;
        ctx.strokeStyle = alpha(T.dark ? "#FFFFFF" : "#000000", 0.06);
        ctx.lineWidth = 1 * u;
        ctx.beginPath();
        for (let x = -off; x < W; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, H);
        }
        for (let y = -off; y < H; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
        }
        ctx.stroke();
        // Fade the grid out at the edges so it reads as depth, not graph paper.
        const fade = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, R * 0.7);
        fade.addColorStop(0, alpha(T.bg[0], 0));
        fade.addColorStop(1, alpha(T.bg[0], 0.9));
        ctx.fillStyle = fade;
        ctx.fillRect(0, 0, W, H);
      }
    });
  }

  /** Film grain: a noise tile jittered every frame, blended over everything. */
  function grain(amount = 0.07) {
    const tile = picture(GRAIN);
    // At the tile's own size: scaling it costs ten times as much and softens it.
    const s = tile.width;
    const ox = -hash(m.frame) * s;
    const oy = -hash(m.frame + 0.5) * s;
    layer(() => {
      fade(amount);
      ctx.globalCompositeOperation = "overlay";
      for (let y = oy; y < H; y += s)
        for (let x = ox; x < W; x += s) ctx.drawImage(tile, x, y, s, s);
    });
  }

  /** Darker edges pull the eye to the middle. */
  function vignette(strength = 0.55) {
    layer(() => {
      const g = ctx.createRadialGradient(
        W / 2,
        H / 2,
        Math.min(W, H) * 0.3,
        W / 2,
        H / 2,
        Math.hypot(W, H) * 0.62,
      );
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, `rgba(0,0,0,${strength})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    });
  }

  /** Out-of-focus specks drifting up at three depths. */
  function bokeh({ count = 26, color = T.accent, opacity = 0.5 } = {}) {
    layer(() => {
      for (let i = 0; i < count; i++) {
        const depth = 0.3 + hash(i) * 0.7;
        const r = (6 + 34 * depth * depth) * u;
        const x = hash(i + 7) * W + Math.sin(t * 0.4 + i) * 20 * u;
        const y =
          ((((hash(i + 3) * H - t * 40 * u * depth) % (H + r * 2)) + H + r * 2) % (H + r * 2)) - r;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const a = opacity * (0.25 + 0.75 * (1 - depth)) * (0.6 + 0.4 * Math.sin(t * 1.3 + i * 2));
        g.addColorStop(0, alpha(i % 3 ? color : T.accent2, a));
        g.addColorStop(1, alpha(i % 3 ? color : T.accent2, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  /** A warm light leak sweeping across at a transition. */
  function leak(at: number, dur = 0.9, colors = ["#FFB86B", "#FF5E7E"]) {
    const p = (t - at) / dur;
    if (p < 0 || p > 1) return;
    const a = Math.sin(Math.PI * p);
    layer(() => {
      ctx.globalCompositeOperation = "screen";
      colors.forEach((c, i) => {
        const x = lerp(-0.3, 1.3, expo(p) * 0.6 + p * 0.4) * W + i * 0.18 * W;
        const y = H * (0.25 + 0.5 * i);
        const r = Math.max(W, H) * (0.55 - i * 0.1);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, alpha(c, 0.85 * a));
        g.addColorStop(1, alpha(c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      });
    });
  }

  /** A soft dark band across the frame behind text, so it reads on any footage. */
  function scrim({
    y,
    h = 600 * u,
    strength = 0.6,
    at = 0,
    out = Infinity,
  }: {
    y: number;
    h?: number;
    strength?: number;
    at?: number;
    out?: number;
  }) {
    const a = presence(t, at, out, 0.2, 0.4);
    if (!a) return;
    layer(() => {
      const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.5, `rgba(0,0,0,${strength * a})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, y - h / 2, W, h);
    });
  }

  /** A two-frame white flash on a hit. */
  function flash(at: number, dur = 0.12, color = "#FFFFFF") {
    const p = (t - at) / dur;
    if (p < 0 || p > 1) return;
    layer(() => {
      fade((1 - p) * 0.8);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, W, H);
    });
  }

  return { backdrop, grain, vignette, bokeh, leak, scrim, flash };
}
