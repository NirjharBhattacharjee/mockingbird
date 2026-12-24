// What the kit lays over part of a picture: the glass card, the name plate and
// the bar chart, and the bands that wipe across it.

import type { Core } from "./core.ts";
import type { light } from "./light.ts";
import { alpha, type Box, clamp, easeIn, expo, lerp, presence } from "./math.ts";

export function panels(
  { ctx, t, m, W, H, u, T, font, layer, fade }: Core,
  { drop, rim }: ReturnType<typeof light>,
) {
  /**
   * A frosted-glass card: the footage behind it blurred, a light fill, a hairline
   * border lit from the top-left, and a deep soft shadow. It rises in and
   * sinks out; `inner(box, presence)` draws its contents.
   */
  function glass({
    x,
    y,
    w,
    h,
    r = 36,
    at,
    out = Infinity,
    frost = true,
    inner,
  }: Box & {
    r?: number;
    at: number;
    out?: number;
    frost?: boolean;
    inner?: (box: Box, a: number) => void;
  }) {
    const a = presence(t, at, out, 0.55, 0.35);
    if (!a) return;
    const rise = (1 - a) * 40 * u;
    const s = lerp(0.96, 1, a);
    layer(() => {
      fade(a);
      ctx.translate(x + w / 2, y + h / 2 + rise);
      ctx.scale(s, s);
      ctx.translate(-w / 2, -h / 2);
      const R = r * u;
      layer(() => {
        drop(24, 60, "rgba(0,0,0,0.45)");
        ctx.fillStyle = alpha(T.bg[1], T.dark ? 0.55 : 0.6);
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, R);
        ctx.fill();
      });
      if (frost && m.video) {
        layer(() => {
          ctx.beginPath();
          ctx.roundRect(0, 0, w, h, R);
          ctx.clip();
          ctx.filter = `blur(${Math.round(28 * u)}px) saturate(160%)`;
          fade(0.9);
          ctx.drawImage(m.video, x, y, w, h, 0, 0, w, h);
        });
      }
      layer(() => {
        ctx.fillStyle = T.dark ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.55)";
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, R);
        ctx.fill();
        // The edge catches the theme's light, if it names one (#275).
        if (T.light !== undefined) return rim(0, 0, w, h, R);
        const edge = ctx.createLinearGradient(0, 0, w, h);
        edge.addColorStop(0, "rgba(255,255,255,0.45)");
        edge.addColorStop(0.4, "rgba(255,255,255,0.08)");
        edge.addColorStop(1, "rgba(255,255,255,0.18)");
        ctx.strokeStyle = edge;
        ctx.lineWidth = 2 * u;
        ctx.stroke();
      });
      inner?.({ x: 0, y: 0, w, h }, a);
    });
  }

  /** A name and role: an accent bar grows, a glass plate wipes out from it, the name rises, the role follows. */
  function lowerThird({
    name,
    role,
    at,
    out = at + 4.5,
    x = 70 * u,
    y = H * 0.8,
  }: {
    name: string;
    role?: string;
    at: number;
    out?: number;
    x?: number;
    y?: number;
  }) {
    if (t < at || t > out + 0.5) return;
    const leave = t > out ? easeIn((t - out) / 0.4) : 0;
    const bar = expo((t - at) / 0.35) * (1 - leave);
    const plate = expo((t - at - 0.12) / 0.55) * (1 - leave);
    const nameIn = expo((t - at - 0.22) / 0.5) * (1 - leave);
    const roleIn = expo((t - at - 0.34) / 0.5) * (1 - leave);
    layer(() => {
      ctx.font = font(54, 700);
      const nw = ctx.measureText(name).width;
      ctx.font = font(32, 500);
      const rw = role ? ctx.measureText(role).width : 0;
      const w = Math.max(nw, rw) + 80 * u;
      const h = (role ? 150 : 100) * u;
      ctx.fillStyle = T.accent;
      ctx.shadowColor = alpha(T.accent, 0.8);
      ctx.shadowBlur = 20 * u;
      ctx.fillRect(x, y - h / 2 + (h * (1 - bar)) / 2, 8 * u, h * bar);
      ctx.shadowColor = "transparent";
      layer(() => {
        ctx.beginPath();
        ctx.rect(x + 8 * u, y - h / 2, w * plate, h);
        ctx.clip();
        ctx.fillStyle = alpha(T.bg[0], 0.72);
        ctx.fillRect(x + 8 * u, y - h / 2, w, h);
        const sheen = ctx.createLinearGradient(x, y - h / 2, x + w, y + h / 2);
        sheen.addColorStop(0, "rgba(255,255,255,0.12)");
        sheen.addColorStop(1, "rgba(255,255,255,0.02)");
        ctx.fillStyle = sheen;
        ctx.fillRect(x + 8 * u, y - h / 2, w, h);
        ctx.textBaseline = "middle";
        fade(nameIn);
        ctx.fillStyle = "#FFFFFF";
        ctx.font = font(54, 700);
        ctx.fillText(name, x + 40 * u, y - (role ? 22 : 0) * u + (1 - nameIn) * 30 * u);
        if (role) {
          fade(roleIn);
          ctx.fillStyle = T.accent;
          ctx.font = font(32, 500);
          ctx.fillText(role, x + 40 * u, y + 34 * u + (1 - roleIn) * 20 * u);
        }
      });
    });
  }

  /**
   * A full-frame transition: two diagonal bands (accent, then dark) sweep
   * across, cover the frame at `at`, and uncover it. Swap what's underneath
   * at `at`. Returns true while the frame is fully covered.
   */
  function wipe(at: number, dur = 0.7, dir = 1) {
    const p = (t - (at - dur / 2)) / dur;
    if (p < 0 || p > 1) return false;
    const span = W + H;
    // How far the frame goes along the tilted path. Any further is time the bands spend out of
    // sight: at 24 frames a second they were in and across between two frames.
    const reach = ((W * Math.cos(0.35) + H * Math.sin(0.35)) / 2) * 1.05;
    layer(() => {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-0.35 * dir);
      [T.accent, T.bg[0]].forEach((c, i) => {
        const lead = expo(clamp(p * 2 - i * 0.18));
        // The dark band leaves a little later, and is out by the end.
        const tail = easeIn(clamp((p * 2 - 1 - i * 0.05) / 0.95));
        // Both edges cross the whole frame: the front to cover it, then the back to uncover it.
        const x0 = lerp(-reach, reach, tail) * dir;
        const x1 = lerp(-reach, reach, lead) * dir;
        ctx.fillStyle = c;
        ctx.fillRect(Math.min(x0, x1), -span, Math.abs(x1 - x0), span * 2);
      });
    });
    return p > 0.45 && p < 0.55;
  }

  /** Bars that grow one after another, with their values counting (Vox-style chart). */
  function bars({
    data,
    x,
    y,
    w,
    h,
    at,
    out = Infinity,
  }: {
    data: { label: string; value: number }[];
    x: number;
    y: number;
    w: number;
    h: number;
    at: number;
    out?: number;
  }) {
    const a = presence(t, at, out, 0.3, 0.3);
    if (!a) return;
    const max = Math.max(...data.map((d) => d.value));
    const gap = w * 0.06;
    const bw = (w - gap * (data.length - 1)) / data.length;
    layer(() => {
      fade(a);
      ctx.strokeStyle = alpha(T.dark ? "#FFFFFF" : "#000000", 0.25);
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w * expo((t - at) / 0.5), y + h);
      ctx.stroke();
      data.forEach((d, i) => {
        const p = expo((t - at - 0.2 - i * 0.12) / 0.8);
        const bh = (h - 70 * u) * (d.value / max) * p;
        const bx = x + i * (bw + gap);
        const g = ctx.createLinearGradient(0, y + h - bh, 0, y + h);
        g.addColorStop(0, i === data.length - 1 ? T.accent : alpha(T.ink, 0.85));
        g.addColorStop(1, i === data.length - 1 ? alpha(T.accent2, 0.6) : alpha(T.ink, 0.25));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(bx, y + h - bh, bw, bh, [12 * u, 12 * u, 0, 0]);
        ctx.fill();
        ctx.fillStyle = T.ink;
        ctx.textAlign = "center";
        ctx.font = font(34, 700);
        fade(a * clamp(p * 2 - 0.5));
        ctx.fillText(
          Math.round(d.value * p).toLocaleString("en-US"),
          bx + bw / 2,
          y + h - bh - 26 * u,
        );
        ctx.fillStyle = T.mute;
        ctx.font = font(26, 500);
        ctx.fillText(d.label, bx + bw / 2, y + h + 40 * u);
        fade(a);
      });
    });
  }

  return { glass, lowerThird, wipe, bars };
}
