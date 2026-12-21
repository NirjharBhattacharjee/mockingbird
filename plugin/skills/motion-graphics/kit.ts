// The motion-graphics kit: a design system for mockingbird's `motion` tool.
// An HTML page imports kit.js (built from this file: `bun run kit`) by
// absolute path, hands its draw function to `page()`, makes one
// `kit(ctx, t, m, THEMES.x)` per frame and draws with it on the page's
// canvas. Every piece is a pure function of time.
//
// What it's built from is in docs/STYLE-STUDY.md: depth (parallax, blur,
// vignette), light (gradients, glow), texture (grain), a camera that never
// stops, soft staggered reveals, and a sound on every beat.

import { atmosphere } from "./kit/atmosphere.ts";
import { core } from "./kit/core.ts";
import { effects } from "./kit/effects.ts";
import { footage } from "./kit/footage.ts";
import { light } from "./kit/light.ts";
import {
  alpha,
  type Box,
  clamp,
  easeIn,
  expo,
  type Line,
  lerp,
  presence,
  type Run,
  spring,
} from "./kit/math.ts";
import { picture } from "./kit/page.ts";
import { paperPieces } from "./kit/paper.ts";
import { scene } from "./kit/scene.ts";
import { THEMES, type Theme } from "./kit/themes.ts";

export { sfx } from "./assets.ts";
export {
  type Cam,
  type CameraMove,
  cameraAt,
  handheld,
  move,
  noise,
  type Preset,
  project,
  REST,
  shake,
} from "./kit/camera.ts";
export {
  alpha,
  clamp,
  cutPoints,
  easeIn,
  expo,
  hash,
  lerp,
  presence,
  spring,
  words,
} from "./kit/math.ts";
export { page, picture } from "./kit/page.ts";
export { THEMES, type Theme } from "./kit/themes.ts";

// ---------------------------------------------------------------- the kit

export function kit(ctx: any, t: number, m: any, theme: Theme = THEMES.night as Theme) {
  // Each module takes the one core and returns its pieces.
  const shared = core(ctx, t, m, theme);
  const { W, H, u, T, font, fit, layer, fade, soften } = shared;
  const lit = light(shared);
  const { drop, rim } = lit;
  const air = atmosphere(shared);
  const { backdrop, bokeh, vignette } = air;

  // ------------------------------------------------------------ type

  /** Lay out runs of mixed type on one line; returns pieces with x offsets and the total width. */
  function layout(line: Line, size: number, color = T.ink, gap = 0) {
    const runs: Run[] = typeof line === "string" ? [{ text: line }] : line;
    const pieces: { text: string; font: string; color: string; x: number; w: number }[] = [];
    let x = 0;
    for (const r of runs) {
      const f = font(r.size ?? size, r.weight ?? 800, r.family ?? T.display, r.italic);
      ctx.font = f;
      const space = ctx.measureText(" ").width + gap;
      for (const word of r.text.split(/(\s+)/)) {
        if (!word) continue;
        if (/^\s+$/.test(word)) {
          x += space;
          continue;
        }
        const w = ctx.measureText(word).width;
        pieces.push({ text: word, font: f, color: r.color ?? color, x, w });
        x += w;
      }
    }
    return { pieces, width: x };
  }

  /**
   * A kinetic title: words arrive one after another, each rising out of a
   * blur and settling (or slamming down from oversize), then leave the same
   * way. Lines can mix weights, italics and colours: [{ text: "Linear.",
   * weight: 700 }, { text: " At your command.", weight: 400, color: mute }].
   */
  function title({
    lines,
    at,
    out = Infinity,
    x = W / 2,
    y = H / 2,
    size = 110,
    leading = 1.08,
    align = "center" as "center" | "left",
    stagger = 0.06,
    style = "rise" as "rise" | "slam" | "blur",
    glow = false,
    gradient = false,
    maxWidth = W * 0.88,
  }: {
    lines: Line[];
    at: number;
    out?: number;
    x?: number;
    y?: number;
    size?: number;
    leading?: number;
    align?: "center" | "left";
    stagger?: number;
    style?: "rise" | "slam" | "blur";
    glow?: boolean;
    gradient?: boolean;
    maxWidth?: number;
  }) {
    if (t < at) return;
    const laid = lines.map((l) => layout(l, size));
    const total = laid.reduce((a, l) => a + l.pieces.length, 0);
    // The last word leaves (total - 1) staggers after the first, and takes 0.4 s.
    if (t > out + (total - 1) * stagger * 0.5 + 0.45) return;
    const widest = Math.max(...laid.map((l) => l.width));
    const fit = Math.min(1, maxWidth / widest);
    const lineH = size * u * leading * fit;
    const top = y - (lineH * (laid.length - 1)) / 2;
    let n = 0;
    layer(() => {
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      laid.forEach((l, li) => {
        const left = align === "center" ? x - (l.width * fit) / 2 : x;
        for (const p of l.pieces) {
          const i = n++;
          const pin = expo((t - at - i * stagger) / 0.55);
          const pout = t > out ? easeIn((t - out - (total - 1 - i) * stagger * 0.5) / 0.4) : 0;
          if (pin <= 0 || pout >= 1) continue;
          const vis = pin * (1 - pout);
          layer(() => {
            const cx = left + (p.x + p.w / 2) * fit;
            const cy = top + li * lineH;
            ctx.translate(cx, cy + (1 - pin) * size * u * 0.45 - pout * size * u * 0.35);
            const s =
              style === "slam"
                ? lerp(1.6, 1, spring(t, { start: at + i * stagger, stiffness: 260, damping: 20 }))
                : 1;
            ctx.scale(fit * s, fit * s);
            fade(clamp(vis));
            const blur = (style === "blur" ? 22 : 12) * u * (1 - pin + pout);
            ctx.font = p.font;
            // Out of focus: the word blurred, cross-fading to the sharp word as it lands.
            const soft = clamp(blur / (6 * u));
            if (soft > 0) {
              // soften opens a layer under this one's fade, so it takes `soft` alone.
              soften(() => ctx.fillText(p.text, -p.w / 2, 0), p.color, blur, soft);
              fade(clamp(vis) * (1 - soft));
            }
            if (glow) {
              ctx.shadowColor = alpha(T.accent, 0.8);
              ctx.shadowBlur = 40 * u;
            } else {
              drop(8, 24, "rgba(0,0,0,0.45)");
            }
            if (gradient && p.color === T.ink) {
              const g = ctx.createLinearGradient(
                -p.w / 2,
                -size * u * 0.5,
                p.w / 2,
                size * u * 0.5,
              );
              g.addColorStop(0, T.ink);
              g.addColorStop(1, T.accent);
              ctx.fillStyle = g;
            } else ctx.fillStyle = p.color;
            ctx.fillText(p.text, -p.w / 2, 0);
          });
        }
      });
    });
  }

  /** Small capitals, tracked out, for a kicker above a title ("CHAPTER 02"). */
  function kicker({
    text,
    at,
    out = Infinity,
    x = W / 2,
    y,
    size = 30,
    color = T.accent,
    align = "center" as "center" | "left",
  }: {
    text: string;
    at: number;
    out?: number;
    x?: number;
    y: number;
    size?: number;
    color?: string;
    align?: "center" | "left";
  }) {
    const a = presence(t, at, out, 0.5, 0.3);
    if (!a) return;
    layer(() => {
      ctx.font = font(size, 600, T.mono);
      const track = size * u * 0.28;
      const chars = text.toUpperCase().split("");
      const width = chars.reduce((s, c) => s + ctx.measureText(c).width + track, -track);
      let cx = align === "center" ? x - width / 2 : x;
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      // Letters type on left to right.
      const shown = Math.ceil(chars.length * clamp((t - at) / 0.35));
      chars.slice(0, shown).forEach((c) => {
        fade(a);
        ctx.fillText(c, cx, y);
        cx += ctx.measureText(c).width + track;
      });
    });
  }

  /** A number that counts up with the expo curve; tabular digits so it doesn't wobble. */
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
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const pop = spring(t, { from: 0.85, to: 1, start: at, stiffness: 180, damping: 14 });
      ctx.translate(x, y);
      ctx.scale(pop, pop);
      ctx.shadowColor = alpha(T.accent, 0.55);
      ctx.shadowBlur = 50 * u;
      const g = ctx.createLinearGradient(0, -size * u * 0.5, 0, size * u * 0.5);
      g.addColorStop(0, color);
      g.addColorStop(1, alpha(T.accent, 1));
      ctx.fillStyle = g;
      ctx.fillText(text, 0, 0);
    });
  }

  /** Text typed out, with a blinking cursor. */
  function typewriter({
    text,
    at,
    cps = 28,
    x,
    y,
    size = 40,
    color = T.ink,
    out = Infinity,
    family = T.mono,
  }: {
    text: string;
    at: number;
    cps?: number;
    x: number;
    y: number;
    size?: number;
    color?: string;
    out?: number;
    family?: string;
  }) {
    const a = presence(t, at, out, 0.15, 0.3);
    if (!a) return;
    const n = Math.floor(clamp((t - at) * cps, 0, text.length));
    layer(() => {
      fade(a);
      ctx.font = font(size, 500, family);
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      const shown = text.slice(0, n);
      ctx.fillText(shown, x, y);
      if (Math.floor(t * 2.2) % 2 === 0 || n < text.length) {
        ctx.fillStyle = T.accent;
        ctx.fillRect(
          x + ctx.measureText(shown).width + 4 * u,
          y - size * u * 0.5,
          size * u * 0.5,
          size * u,
        );
      }
    });
  }

  /**
   * Captions from m.cues (perCue 3, the spoken word *marked*). A group of
   * words pops in together; a pill in the accent colour slides from word to
   * word under the one being said.
   */
  function captions({ y = H * 0.7, size = 78, upper = true, maxWidth = W * 0.86 } = {}) {
    const cues: { start: number; end: number; text: string }[] = m.cues ?? [];
    const i = cues.findIndex((c) => t >= c.start && t < Math.max(c.end, c.start + 0.08));
    if (i < 0) return;
    const cue = cues[i] as { start: number; end: number; text: string };
    const plain = (c: { text: string }) => c.text.replace(/\*/g, "");
    const lit = (c: { text: string }) => c.text.split(/\s+/).findIndex((w) => /^\*.+\*$/.test(w));
    // The group started at the first earlier cue with the same words.
    let g = i;
    while (g > 0 && plain(cues[g - 1] as { text: string }) === plain(cue)) g--;
    const groupStart = (cues[g] as { start: number }).start;
    const text = upper ? plain(cue).toUpperCase() : plain(cue);
    // Wider word spacing than prose, so the pill never crowds a neighbour.
    const l = layout(text, size, T.ink, size * u * 0.3);
    const fit = Math.min(1, maxWidth / l.width);
    const now = lit(cue);
    const prev = i > g ? lit(cues[i - 1] as { text: string }) : now;
    const slide = expo((t - cue.start) / 0.14);
    const box = (k: number) => {
      const p = l.pieces[k] ?? l.pieces[0];
      return p ? { x: p.x, w: p.w } : { x: 0, w: 0 };
    };
    const a = box(prev);
    const b = box(now);
    const pill = { x: lerp(a.x, b.x, slide), w: lerp(a.w, b.w, slide) };
    const enter = expo((t - groupStart) / 0.22);
    layer(() => {
      ctx.translate(W / 2, y + (1 - enter) * 26 * u);
      const s = fit * lerp(0.9, 1, enter);
      ctx.scale(s, s);
      ctx.translate(-l.width / 2, 0);
      fade(enter);
      const padX = size * u * 0.22;
      const padY = size * u * 0.62;
      ctx.fillStyle = T.accent;
      ctx.shadowColor = alpha(T.accent, 0.6);
      ctx.shadowBlur = 30 * u;
      ctx.beginPath();
      ctx.roundRect(pill.x - padX, -padY, pill.w + padX * 2, padY * 2, 18 * u);
      ctx.fill();
      drop(6, 18, "rgba(0,0,0,0.55)");
      ctx.textBaseline = "middle";
      l.pieces.forEach((p, k) => {
        ctx.font = p.font;
        const on = k === now;
        if (on) ctx.shadowColor = "transparent";
        else ctx.shadowColor = "rgba(0,0,0,0.55)";
        ctx.fillStyle = on ? T.onAccent : T.ink;
        ctx.fillText(p.text, p.x, 2 * u);
      });
    });
  }

  // ------------------------------------------------------------ annotations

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

  // ------------------------------------------------------------ cards and structure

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
    layer(() => {
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-0.35 * dir);
      [T.accent, T.bg[0]].forEach((c, i) => {
        const lead = expo(clamp(p * 2 - i * 0.18));
        const tail = easeIn(clamp(p * 2 - 1 - i * 0.05));
        const x0 = lerp(-span, span, tail * 0.5) * dir;
        const x1 = lerp(-span, span, 0.5 + lead * 0.5) * dir;
        ctx.fillStyle = c;
        ctx.fillRect(
          Math.min(x0, x1) - span * 0.5 * (1 - lead),
          -span,
          Math.abs(x1 - x0) + span * 0.5 * (1 - lead),
          span * 2,
        );
      });
    });
    return p > 0.45 && p < 0.55;
  }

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
  }: {
    num: string;
    label?: string;
    title: Line[];
    at: number;
    out: number;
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
    layer(() => {
      backdrop({ opacity: 0.94 * a });
      fade(a);
      ctx.font = `900 ${Math.round(size * 4 * u)}px ${T.serif}`;
      ctx.fillStyle = alpha(T.accent, 0.9);
      ctx.textBaseline = "alphabetic";
      ctx.shadowColor = alpha(T.accent, 0.6);
      ctx.shadowBlur = 50 * u;
      ctx.fillText("\u201C", W * 0.14 - 20 * u, top + size * u * 1.3 - (1 - a) * 40 * u);
    });
    title({
      lines: lines.map((l) => [{ text: l, italic: true, weight: 500, family: T.serif }]),
      at: at + 0.15,
      out,
      x: W * 0.14,
      y: top + ((lines.length - 1) * lineH) / 2,
      align: "left",
      size,
      leading: 1.25,
      stagger: 0.035,
      style: "blur",
    });
    if (by)
      kicker({
        text: `— ${by}`,
        at: at + 0.6,
        out,
        x: W * 0.14,
        y: top + lines.length * lineH + 20 * u,
        align: "left",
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
        layer(() => {
          ctx.translate(cx + w / 2, 0);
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
          const bx = -w / 2 + pad;
          const bs = size * u * 0.8;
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
          ctx.fillText(it.label, bx + bs + pad * 0.6, 2 * u);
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

  return {
    W,
    H,
    u,
    /** The canvas context and the scene, for pieces a script draws itself. */
    ctx,
    m,
    theme: T,
    font,
    fit,
    layer,
    fade,
    ...lit,
    ...scene(shared),
    ...air,
    ...footage(shared, lit),
    ...paperPieces(shared, lit),
    ...effects(shared, stroke),
    layout,
    title,
    kicker,
    counter,
    typewriter,
    captions,
    stroke,
    ring,
    arrow,
    highlight,
    reticle,
    spotlight,
    glass,
    lowerThird,
    wrap,
    quote,
    wipe,
    chapter,
    checklist,
    progress,
    photo,
    bars,
  };
}
