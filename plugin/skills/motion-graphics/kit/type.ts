// The kit's type: titles, kickers, counters, typed text and captions.

import type { Core } from "./core.ts";
import { counting } from "./counter.ts";
import type { Light } from "./light.ts";
import {
  alpha,
  clamp,
  direction,
  easeIn,
  expo,
  graphemes,
  type Line,
  lerp,
  presence,
  RTL,
  type Run,
  spring,
} from "./math.ts";
import { rtlWords } from "./rtl.ts";

export function type(core: Core, { drop }: Light) {
  const { ctx, t, m, W, H, u, T, font, layer, fade, soften } = core;
  const { counter } = counting(core);

  /** A word of a line, `x` from the line's left end. `draw` puts its own left end at a point. */
  type Piece = {
    text: string;
    font: string;
    color: string;
    x: number;
    w: number;
    /** The word without punctuation that stands apart from it, and that punctuation; each draws from the piece's `x`. */
    core?: { x: number; w: number; draw: Piece["draw"] };
    loose?: Piece["draw"];
    draw: (x: number, y: number) => void;
  };

  /**
   * Lay out runs of mixed type on one line; returns pieces with x offsets, in the order they're
   * read, and the total width. `way` is which way the line runs, or else its first letter says.
   */
  function layout(
    line: Line,
    size: number,
    color = T.ink,
    gap = 0,
    way?: "ltr" | "rtl",
  ): { pieces: Piece[]; width: number; rtl?: boolean } {
    const runs: Run[] = typeof line === "string" ? [{ text: line }] : line;
    const face = (r: Run) => font(r.size ?? size, r.weight ?? 800, r.family ?? T.display, r.italic);
    if (way === "rtl" || runs.some((r) => RTL.test(r.text))) {
      const set = runs.map((r) => ({ text: r.text.replace(/\s+/g, " "), font: face(r) }));
      const { words, ...of } = rtlWords(ctx, set, { gap, way });
      const pieces = words.map(({ run, ...w }) => ({
        ...w,
        font: face(runs[run] as Run),
        color: runs[run]?.color ?? color,
      }));
      return { pieces, ...of };
    }
    const pieces: Piece[] = [];
    let x = 0;
    for (const r of runs) {
      const f = face(r);
      ctx.font = f;
      const space = ctx.measureText(" ").width + gap;
      for (const word of r.text.split(/(\s+)/)) {
        if (!word) continue;
        if (/^\s+$/.test(word)) {
          x += space;
          continue;
        }
        const w = ctx.measureText(word).width;
        const draw = (px: number, y: number) => ctx.fillText(word, px, y);
        pieces.push({ text: word, font: f, color: r.color ?? color, x, w, draw });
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
   * A line in Arabic, Hebrew or the like runs from the right. `way` is for
   * lines that are one text wrapped, which all run the way the text does.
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
    way,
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
    way?: "ltr" | "rtl";
  }) {
    if (t < at) return;
    const laid = lines.map((l) => layout(l, size, T.ink, 0, way));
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
        // Beside each other the lines share a left edge, or a right one where they start there.
        const edge = l.rtl ? x + (widest - l.width) * fit : x;
        const left = align === "center" ? x - (l.width * fit) / 2 : edge;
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
              soften(() => p.draw(-p.w / 2, 0), p.color, blur, soft);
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
            p.draw(-p.w / 2, 0);
          });
        }
      });
    });
  }

  /** Small capitals, tracked out, for a kicker above a title ("CHAPTER 02"). Arabic and Hebrew aren't tracked. */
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
      if (RTL.test(text)) {
        // Spacing its letters would break the joins, so the words come on whole, in reading order.
        const { width, words } = rtlWords(ctx, text.toUpperCase());
        const left = align === "center" ? x - width / 2 : x;
        ctx.textBaseline = "middle";
        ctx.fillStyle = color;
        fade(a);
        const shown = Math.ceil(words.length * clamp((t - at) / 0.35));
        for (const w of words.slice(0, shown)) w.draw(left + w.x, y);
        return;
      }
      const track = size * u * 0.28;
      const chars = graphemes(text.toUpperCase());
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

  /** Text typed out, with a blinking cursor. Arabic or Hebrew is typed from the right end of where it'll be. */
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
    const chars = graphemes(text);
    const n = Math.floor(clamp((t - at) * cps, 0, chars.length));
    layer(() => {
      fade(a);
      ctx.font = font(size, 500, family);
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      const shown = chars.slice(0, n).join("");
      const rtl = direction(text) === "rtl";
      if (rtl) {
        ctx.direction = "rtl";
        ctx.textAlign = "right";
      }
      const right = rtl ? x + ctx.measureText(text).width : 0;
      ctx.fillText(shown, rtl ? right : x, y);
      if (Math.floor(t * 2.2) % 2 === 0 || n < chars.length) {
        ctx.fillStyle = T.accent;
        ctx.fillRect(
          rtl
            ? right - ctx.measureText(shown).width - (4 + size * 0.5) * u
            : x + ctx.measureText(shown).width + 4 * u,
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
    const piece = (k: number) => l.pieces[k] ?? l.pieces[0];
    const box = (k: number) => piece(k)?.core ?? piece(k) ?? { x: 0, w: 0 };
    const [a, b] = [box(prev), box(now)];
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
        const ink = (on: boolean, draw?: Piece["draw"]) => {
          ctx.shadowColor = on ? "transparent" : "rgba(0,0,0,0.55)";
          ctx.fillStyle = on ? T.onAccent : T.ink;
          draw?.(p.x, 2 * u);
        };
        if (k === now) ink(false, p.loose);
        ink(k === now, (k === now && p.core?.draw) || p.draw);
      });
    });
  }

  return { layout, title, kicker, counter, typewriter, captions };
}
