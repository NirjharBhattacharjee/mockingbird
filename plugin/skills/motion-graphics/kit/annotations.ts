// What the kit draws over a picture to point at part of it: rings, arrows,
// highlights, a reticle and a spotlight.

import type { Core } from "./core.ts";
import { alpha, clamp, expo, lerp, presence } from "./math.ts";

export function annotations({ ctx, t, W, H, u, T, layer, fade }: Core) {
  /** Stroke a path progressively. `length` is the path's length (the helpers below compute it). */
  function stroke(
    path: (c: any) => void,
    length: number,
    p: number,
    { color = T.accent, width = 8, glow = true } = {},
  ) {
    if (p <= 0) return;
    layer(() => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * u;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (glow) {
        ctx.shadowColor = alpha(color, 0.7);
        ctx.shadowBlur = 24 * u;
      }
      ctx.setLineDash([length, length + 1]);
      ctx.lineDashOffset = length * (1 - clamp(p));
      ctx.beginPath();
      path(ctx);
      ctx.stroke();
    });
  }

  /** A marker circle drawn around something, slightly more than once round, like a hand would. */
  function ring({
    x,
    y,
    rx,
    ry = rx,
    at,
    out = Infinity,
    dur = 0.55,
    color = T.accent,
    width = 7,
  }: {
    x: number;
    y: number;
    rx: number;
    ry?: number;
    at: number;
    out?: number;
    dur?: number;
    color?: string;
    width?: number;
  }) {
    const a = presence(t, at, out, 0.01, 0.3);
    if (!a) return;
    const turns = 1.12;
    const len = Math.PI * (rx + ry) * turns;
    layer(() => {
      fade(a);
      stroke(
        (c) => {
          const steps = 64;
          for (let i = 0; i <= steps; i++) {
            const th = -2.2 + (i / steps) * Math.PI * 2 * turns;
            const wob = 1 + 0.04 * Math.sin(i * 0.7);
            const px = x + Math.cos(th) * rx * wob;
            const py = y + Math.sin(th) * ry * wob * (1 + 0.05 * (i / steps));
            i ? c.lineTo(px, py) : c.moveTo(px, py);
          }
        },
        len,
        expo((t - at) / dur),
        { color, width },
      );
    });
  }

  /** A curved arrow that draws itself from (x1, y1) to (x2, y2), then grows its head. */
  function arrow({
    x1,
    y1,
    x2,
    y2,
    bend = 0.25,
    at,
    out = Infinity,
    dur = 0.5,
    color = T.accent,
    width = 8,
  }: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    bend?: number;
    at: number;
    out?: number;
    dur?: number;
    color?: string;
    width?: number;
  }) {
    const a = presence(t, at, out, 0.01, 0.3);
    if (!a) return;
    const mx = (x1 + x2) / 2 - (y2 - y1) * bend;
    const my = (y1 + y2) / 2 + (x2 - x1) * bend;
    let len = 0;
    let px = x1;
    let py = y1;
    for (let i = 1; i <= 24; i++) {
      const s = i / 24;
      const qx = (1 - s) ** 2 * x1 + 2 * (1 - s) * s * mx + s * s * x2;
      const qy = (1 - s) ** 2 * y1 + 2 * (1 - s) * s * my + s * s * y2;
      len += Math.hypot(qx - px, qy - py);
      px = qx;
      py = qy;
    }
    const p = expo((t - at) / dur);
    layer(() => {
      fade(a);
      stroke(
        (c) => {
          c.moveTo(x1, y1);
          c.quadraticCurveTo(mx, my, x2, y2);
        },
        len,
        p,
        { color, width },
      );
      const head = clamp((p - 0.75) / 0.25);
      if (head > 0) {
        const ang = Math.atan2(y2 - my, x2 - mx);
        const hl = 34 * u * head;
        stroke(
          (c) => {
            c.moveTo(x2 - Math.cos(ang - 0.5) * hl, y2 - Math.sin(ang - 0.5) * hl);
            c.lineTo(x2, y2);
            c.lineTo(x2 - Math.cos(ang + 0.5) * hl, y2 - Math.sin(ang + 0.5) * hl);
          },
          hl * 2.2,
          1,
          { color, width },
        );
      }
    });
  }

  /** A highlighter swipe behind a stretch of the frame, left to right. */
  function highlight({
    x,
    y,
    w,
    h,
    at,
    out = Infinity,
    color = T.accent,
    dur = 0.35,
  }: {
    x: number;
    y: number;
    w: number;
    h: number;
    at: number;
    out?: number;
    color?: string;
    dur?: number;
  }) {
    const a = presence(t, at, out, 0.01, 0.3);
    if (!a) return;
    layer(() => {
      fade(a * 0.85);
      ctx.globalCompositeOperation = T.dark ? "screen" : "multiply";
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w * expo((t - at) / dur), h, 8 * u);
      ctx.fill();
    });
  }

  /** A HUD target: brackets that close in and a dashed ring that turns (Kurzgesagt). */
  function reticle({
    x,
    y,
    r = 120,
    at,
    out = Infinity,
    color = T.ink,
  }: {
    x: number;
    y: number;
    r?: number;
    at: number;
    out?: number;
    color?: string;
  }) {
    const a = presence(t, at, out, 0.35, 0.3);
    if (!a) return;
    const R = r * u * lerp(1.8, 1, expo((t - at) / 0.5));
    layer(() => {
      fade(a);
      ctx.strokeStyle = color;
      ctx.lineWidth = 4 * u;
      ctx.shadowColor = alpha(T.accent, 0.8);
      ctx.shadowBlur = 16 * u;
      ctx.translate(x, y);
      layer(() => {
        ctx.rotate(t * 0.8);
        ctx.setLineDash([18 * u, 14 * u]);
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, Math.PI * 2);
        ctx.stroke();
      });
      const b = R * 1.25;
      const k = R * 0.35;
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as [number, number][]) {
        ctx.beginPath();
        ctx.moveTo(sx * b, sy * (b - k));
        ctx.lineTo(sx * b, sy * b);
        ctx.lineTo(sx * (b - k), sy * b);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, 5 * u, 0, Math.PI * 2);
      ctx.fillStyle = T.accent;
      ctx.fill();
    });
  }

  /** Dim everything but a soft circle. */
  function spotlight({
    x,
    y,
    r = 260,
    at,
    out = Infinity,
    dim = 0.65,
  }: {
    x: number;
    y: number;
    r?: number;
    at: number;
    out?: number;
    dim?: number;
  }) {
    const a = presence(t, at, out, 0.4, 0.4);
    if (!a) return;
    layer(() => {
      const R = r * u;
      const g = ctx.createRadialGradient(x, y, R * 0.8, x, y, R * 1.6);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, `rgba(0,0,0,${dim * a})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    });
  }

  return { stroke, ring, arrow, highlight, reticle, spotlight };
}
