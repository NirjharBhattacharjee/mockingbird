// The kit's type: titles, kickers, counters, typed text and captions.

import type { Core } from "./core.ts";
import type { Light } from "./light.ts";
import { alpha, clamp, easeIn, expo, type Line, lerp, presence, type Run, spring } from "./math.ts";

export function type({ ctx, t, m, W, H, u, T, font, layer, fade, soften }: Core, { drop }: Light) {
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

  return { layout, title, kicker, counter, typewriter, captions };
}
