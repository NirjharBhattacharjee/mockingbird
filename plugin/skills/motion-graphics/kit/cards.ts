// The cards that carry a video's structure: the chapter card, the pull quote,
// the checklist, the progress bar and the photo.

import type { atmosphere } from "./atmosphere.ts";
import type { Core } from "./core.ts";
import type { light } from "./light.ts";
import {
  alpha,
  clamp,
  direction,
  easeIn,
  expo,
  type Line,
  lerp,
  presence,
  spring,
} from "./math.ts";
import { beneath, picture } from "./page.ts";
import type { type } from "./type.ts";

export function cards(
  { ctx, t, m, W, H, u, T, font, layer, fade }: Core,
  { drop }: ReturnType<typeof light>,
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

  /** Break text into lines no wider than maxWidth at this size and face. */
  function wrap(
    text: string,
    size: number,
    maxWidth: number,
    weight = 500,
    family = T.serif,
    italic = true,
  ) {
    ctx.save();
    ctx.font = font(size, weight, family, italic);
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    ctx.restore();
    return lines;
  }

  /** A pull quote over the whole frame: the footage sinks into the backdrop, a huge quote mark, the words blur in. */
  function quote({
    text,
    by,
    at,
    out,
    size = 84,
  }: {
    text: string;
    by?: string;
    at: number;
    out: number;
    size?: number;
  }) {
    // The backdrop fades after `out`, while the words play their exit.
    const a = presence(t, at, out + 0.5, 0.5, 0.5);
    if (!a) return;
    const lines = wrap(text, size, W * 0.72);
    const lineH = size * u * 1.25;
    const top = H / 2 - (lineH * (lines.length - 1)) / 2;
    // A right-to-left quote is the same card from the right: mark, lines and name (#1134).
    const rtl = direction(text) === "rtl";
    const x = rtl ? W * 0.86 : W * 0.14;
    const align = rtl ? "right" : "left";
    layer(() => {
      backdrop({ opacity: 0.94 * a });
      fade(a);
      ctx.font = `900 ${Math.round(size * 4 * u)}px ${T.serif}`;
      ctx.fillStyle = alpha(T.accent, 0.9);
      ctx.textBaseline = "alphabetic";
      ctx.shadowColor = alpha(T.accent, 0.6);
      ctx.shadowBlur = 50 * u;
      if (rtl) {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
        // Arabic and Hebrew fill their line to the top, so the mark stands clear above it.
        ctx.translate(0, -size * u * 0.6);
      }
      ctx.fillText("\u201C", W * 0.14 - 20 * u, top + size * u * 1.3 - (1 - a) * 40 * u);
    });
    title({
      lines: lines.map((l) => [{ text: l, italic: true, weight: 500, family: T.serif }]),
      at: at + 0.15,
      out,
      x,
      y: top + ((lines.length - 1) * lineH) / 2,
      align,
      size,
      leading: 1.25,
      stagger: 0.035,
      style: "blur",
      way: direction(text),
    });
    if (by)
      kicker({
        text: `— ${by}`,
        at: at + 0.6,
        out,
        x,
        y: top + lines.length * lineH + 20 * u,
        align,
      });
    vignette(0.4 * a);
  }

  /**
   * A row of task chips that stays on screen (MrBeast's checklist): each pops
   * in, and at its `done` time fills with the accent, glows and ticks.
   */
  function checklist({
    items,
    x = W / 2,
    y = H * 0.14,
    at = 0,
    out = Infinity,
    size = 40,
  }: {
    items: { label: string; done?: number }[];
    x?: number;
    y?: number;
    at?: number;
    out?: number;
    size?: number;
  }) {
    if (t < at || t > out + 0.5) return;
    const leave = t > out ? easeIn((t - out) / 0.4) : 0;
    layer(() => {
      ctx.font = font(size, 700);
      const pad = size * u * 0.6;
      const gap = 16 * u;
      const ws = items.map((it) => ctx.measureText(it.label).width + pad * 2 + size * u * 1.1);
      const total = ws.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
      const fit = Math.min(1, (W * 0.92) / total);
      ctx.translate(x, y);
      ctx.scale(fit, fit);
      // The row runs the way its first label does, and each chip the way its own does.
      const back = direction(items[0]?.label ?? "") === "rtl";
      let cx = -total / 2;
      const h = size * u * 1.9;
      items.forEach((it, i) => {
        const w = ws[i] as number;
        const pin =
          spring(t, { from: 0, to: 1, start: at + i * 0.12, stiffness: 240, damping: 16 }) *
          (1 - leave);
        const done = it.done !== undefined && t >= it.done;
        const dp = done ? expo((t - (it.done as number)) / 0.35) : 0;
        const pulse = done ? Math.max(0, 1 - (t - (it.done as number)) / 0.6) : 0;
        const rtl = direction(it.label) === "rtl";
        layer(() => {
          ctx.translate(back ? -cx - w / 2 : cx + w / 2, 0);
          ctx.scale(pin * (1 + 0.12 * pulse), pin * (1 + 0.12 * pulse));
          fade(clamp(pin));
          ctx.shadowColor = done ? alpha(T.accent, 0.9) : "rgba(0,0,0,0.4)";
          ctx.shadowBlur = (done ? 40 + 40 * pulse : 20) * u;
          ctx.fillStyle = done ? T.accent : "rgba(20,20,24,0.72)";
          ctx.beginPath();
          ctx.roundRect(-w / 2, -h / 2, w, h, h / 2);
          ctx.fill();
          ctx.shadowColor = "transparent";
          ctx.strokeStyle = done ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.18)";
          ctx.lineWidth = 2 * u;
          ctx.stroke();
          // The box, then a tick that draws itself.
          const bs = size * u * 0.8;
          const bx = rtl ? w / 2 - pad - bs : -w / 2 + pad;
          ctx.strokeStyle = done ? T.onAccent : "rgba(255,255,255,0.7)";
          ctx.lineWidth = 3.5 * u;
          ctx.beginPath();
          ctx.roundRect(bx, -bs / 2, bs, bs, 6 * u);
          ctx.stroke();
          if (dp > 0) {
            const len = bs * 1.4;
            ctx.setLineDash([len, len]);
            ctx.lineDashOffset = len * (1 - dp);
            ctx.lineCap = "round";
            ctx.lineWidth = 5 * u;
            ctx.beginPath();
            ctx.moveTo(bx + bs * 0.2, 0);
            ctx.lineTo(bx + bs * 0.42, bs * 0.25);
            ctx.lineTo(bx + bs * 0.85, -bs * 0.3);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.fillStyle = done ? T.onAccent : T.ink;
          ctx.textBaseline = "middle";
          ctx.font = font(size, 700);
          if (rtl) {
            ctx.direction = "rtl";
            ctx.textAlign = "right";
          }
          ctx.fillText(it.label, rtl ? bx - pad * 0.6 : bx + bs + pad * 0.6, 2 * u);
        });
        cx += w + gap;
      });
    });
  }

  /** A slim progress bar with a glowing head, along the top or bottom. */
  function progress({ y = H * 0.035, inset = 60 * u, height = 8 * u } = {}) {
    const p = clamp(t / m.duration);
    layer(() => {
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.beginPath();
      ctx.roundRect(inset, y, W - inset * 2, height, height / 2);
      ctx.fill();
      const g = ctx.createLinearGradient(inset, 0, W - inset, 0);
      g.addColorStop(0, T.accent2);
      g.addColorStop(1, T.accent);
      ctx.fillStyle = g;
      ctx.shadowColor = alpha(T.accent, 0.9);
      ctx.shadowBlur = 18 * u;
      ctx.beginPath();
      ctx.roundRect(inset, y, (W - inset * 2) * p, height, height / 2);
      ctx.fill();
    });
  }

  /** A still (a screenshot, a photo) on a floating card that tilts in and drifts. */
  function photo({
    path,
    x,
    y,
    w,
    h,
    at,
    out = Infinity,
    tilt = -0.05,
    r = 28,
  }: {
    path: string;
    x: number;
    y: number;
    w: number;
    h: number;
    at: number;
    out?: number;
    tilt?: number;
    r?: number;
  }) {
    const a = presence(t, at, out, 0.6, 0.35);
    if (!a) return;
    const img = picture(path);
    layer(() => {
      const float = Math.sin(t * 1.1) * 8 * u;
      ctx.translate(x + w / 2, y + h / 2 + float + (1 - a) * 80 * u);
      ctx.rotate(tilt * (0.4 + 0.6 * (1 - a)) + Math.sin(t * 0.7) * 0.008);
      // A skew reads as the card turning toward us in 3D.
      ctx.transform(1, 0, -0.08 * (1 - a), 1, 0, 0);
      const s = lerp(0.85, 1, a);
      ctx.scale(s, s);
      fade(a);
      drop(30, 70, "rgba(0,0,0,0.5)");
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, r * u);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.save();
      ctx.clip();
      // Cover the card, cropping the picture's longer side.
      const k = Math.max(w / img.width, h / img.height);
      const iw = img.width * k;
      const ih = img.height * k;
      ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih);
      ctx.restore();
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      ctx.lineWidth = 2 * u;
      ctx.stroke();
    });
  }

  return { chapter, wrap, quote, checklist, progress, photo };
}
