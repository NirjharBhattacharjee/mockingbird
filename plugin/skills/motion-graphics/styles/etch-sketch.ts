// The red drawing toy: a silver-grey screen in a glossy red plastic case
// with two white knobs. Everything is one thin dark line that only moves
// sideways or up and down: slants and curves come out as little stairs, and
// letters are a single stroke with travel lines between them. The knobs turn
// with the stylus.

import { inked, pieces, unbroken } from "./letters/font.ts";
import {
  along,
  type Cue,
  counting,
  curve,
  ellipse,
  frame,
  hash,
  type Look,
  len,
  type Pt,
  progress,
  type Style,
  type Tone,
  trace,
} from "./look.ts";

const LINE: Record<Tone, number> = { ink: 1, accent: 1, good: 1, bad: 1, muted: 0.55 };

// A single-stroke capital font on a 4 x 6 grid: each glyph is one path of
// points, two digits each (x, y, y down). The stylus never lifts, so a glyph
// starts and ends on its bottom row or its left stem and retraces its own
// lines instead of jumping.
const GLYPH: Record<string, string> = Object.fromEntries(
  `
    A 06 01 10 30 41 46 41 43 03; B 06 00 30 41 42 33 03 33 44 45 36 06; C 46 06 00 40 00 06;
    D 06 00 30 41 45 36 06; E 46 06 00 40 00 03 33 03 06; F 06 00 40 00 03 33 03 06;
    G 06 00 40 00 06 46 43 23 43 46; H 06 00 03 43 40 43 46; I 06 46 26 20 00 40 20 26;
    J 06 05 16 36 45 40 00 40 45 36; K 06 00 03 40 03 46; L 00 06 46; M 06 00 23 40 46;
    N 06 00 46 40 46; O 06 00 40 46 06; P 06 00 40 43 03 06; Q 46 06 00 40 46 24 46;
    R 06 00 40 43 03 13 46; S 06 46 43 03 00 40 00 03 43 46; T 26 20 00 40 20 26;
    U 00 06 46 40 46; V 26 00 26 40 26; W 00 06 23 46 40 46; X 06 40 23 00 23 46;
    Y 26 23 00 23 40 23 26; Z 06 46 06 40 00 40 06; 0 06 00 40 46 06; 1 06 46 26 20 11 20 26;
    2 06 46 06 03 43 40 00 40 43 03 06; 3 06 46 43 03 43 40 00 40 46;
    4 46 40 43 03 00 03 43 46; 5 06 46 43 03 00 40 00 03 43 46; 6 06 00 40 00 06 46 43 03 06;
    7 26 40 00 40 26; 8 06 00 40 43 03 06 46 43; 9 06 46 40 00 03 43;
    % 06 40 23 22 02 00 20 22 23 24 44 46 26 24; ? 26 23 43 40 00 01 00 40 43 23 26; . 25 26;
    , 25 27; ! 26 20; - 06 03 43 03 06
  `
    .split(";")
    .map((g) => g.trim())
    .map((g) => [g[0], g.slice(2)]),
);

/** Turn every slanted step into a sideways move then a vertical one, `step` pixels at a time. */
function stairs(points: Pt[], step: number): Pt[] {
  const out: Pt[] = [points[0] as Pt];
  for (let i = 1; i < points.length; i++) {
    let [x0, y0] = points[i - 1] as Pt;
    let [x1, y1] = points[i] as Pt;
    if (Math.abs(x1 - x0) < 0.5 || Math.abs(y1 - y0) < 0.5) {
      out.push([x1, y1]);
      continue;
    }
    // Build every slant left to right, so a line drawn back over itself lands on the same stairs.
    const back = x1 < x0;
    if (back) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const n = Math.max(1, Math.round(Math.max(Math.abs(dx), Math.abs(dy)) / step));
    const seg: Pt[] = [[x0, y0]];
    for (let k = 1; k <= n; k++) {
      seg.push([x0 + (dx * k) / n, y0 + (dy * (k - 1)) / n]);
      seg.push([x0 + (dx * k) / n, y0 + (dy * k) / n]);
    }
    if (back) seg.reverse();
    out.push(...seg.slice(1));
  }
  return out;
}

function make(ctx: any, t: number, m: any): Look {
  const { W, H, u, X, Y } = frame(m);
  const g = globalThis as any;
  g.__etch ??= new Map();
  const cache: Map<string, any> = g.__etch;
  let stylus: { at: number; pt: Pt } | null = null;
  const side = 0.04 * W;
  const top = 0.05 * H;
  const bottom = 0.12 * H;

  /** Scratch a path through the aluminium powder from `at` over `dur`. */
  function etch(points: Pt[], { at = 0, dur = 0.5, tone = "ink" as Tone } = {}) {
    const p = progress(t, at, dur);
    if (p <= 0) return;
    const { points: drawn } = along(stairs(points, 2.4 * u), p);
    ctx.save();
    ctx.strokeStyle = `rgba(48,50,52,${0.85 * LINE[tone]})`;
    ctx.lineWidth = 1.7 * u;
    ctx.lineJoin = "miter";
    trace(ctx, drawn);
    ctx.stroke();
    ctx.restore();
    if (!stylus || at >= stylus.at) stylus = { at, pt: drawn.at(-1) as Pt };
  }

  /** A string as one continuous line: glyph strokes joined by travel lines. */
  function glyphs(s: string, x: number, y: number, size: number, align = "left") {
    const h = size * 0.75 * u;
    const k = h / 6;
    const adv = k * 5.4;
    // Letters the alphabet lacks come from a font, a fine line at a time.
    const f = 1.2 * u;
    const text = pieces(s, GLYPH).map((r) => {
      const font = !r.glyph && r.text.trim() ? inked(r.text, Math.round((h * 1.6) / f), 400) : null;
      return { ...r, font };
    });
    const rows = text.flatMap((r) => r.font?.cells.map((c) => c[1] * f) ?? []);
    const wide = (r: (typeof text)[number]) => (r.font ? r.font.w * f + k * 1.4 - adv : 0);
    const w = text.length * adv + text.reduce((sum, r) => sum + wide(r), 0) - k * 1.4;
    const left = align === "center" ? X(x) - w / 2 : align === "right" ? X(x) - w : X(x);
    const y0 = Y(y) - h / 2;
    // How far letters from a font reach over the capitals, and under the line.
    const [over, under] = rows.reduce(([a, b], r) => [Math.max(a, -h - r), Math.max(b, r)], [0, 0]);
    const base = y0 + h + under + k * 1.5;
    const pts: Pt[] = [[left, base]];
    // Between strokes the stylus drops to a line under the text, slides along it and climbs back up.
    const go = (p: Pt) => {
      const last = pts.at(-1) as Pt;
      if (Math.hypot(last[0] - p[0], last[1] - p[1]) < 0.5) return;
      if (last[1] !== base) pts.push([last[0], base]);
      if (last[0] !== p[0]) pts.push([p[0], base]);
      pts.push(p);
    };
    let extra = 0;
    for (const [i, r] of text.entries()) {
      const ox = left + i * adv + extra;
      extra += wide(r);
      for (const [j, pair] of (r.glyph?.split(" ") ?? []).entries()) {
        const p: Pt = [ox + Number(pair[0]) * k, y0 + Number(pair[1]) * k];
        j ? pts.push(p) : go(p);
      }
      for (const line of unbroken(r.font?.cells ?? []))
        for (const [j, [cx, cy]] of line.entries()) {
          const p: Pt = [ox + cx * f, y0 + h + cy * f];
          j ? pts.push(p) : go(p);
        }
    }
    go([left + w, base]);
    return { pts, w, base, top: y0 - over, over, under };
  }

  function write(s: string, x: number, y: number, o: Cue & { size?: number; align?: string } = {}) {
    const { at = 0, size = 34, tone = "ink", align = "left" } = o;
    const g0 = glyphs(s, x, y, size, align);
    etch(g0.pts, { at, dur: o.dur ?? 0.07 * len(s) + 0.15, tone });
    return g0;
  }

  function screen() {
    const key = `${W}x${H}`;
    let c = cache.get(key);
    if (!c) {
      c = new OffscreenCanvas(W, H);
      const b = c.getContext("2d");
      const gr = b.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, "#D3D4CF");
      gr.addColorStop(1, "#B9BAB5");
      b.fillStyle = gr;
      b.fillRect(0, 0, W, H);
      for (let i = 0; i < (W * H) / 40; i++) {
        b.fillStyle = hash(i * 1.3) > 0.5 ? "rgba(255,255,255,0.10)" : "rgba(60,60,60,0.07)";
        b.fillRect(hash(i * 0.7) * W, hash(i * 1.9 + 2) * H, u, u);
      }
      cache.set(key, c);
    }
    ctx.drawImage(c, 0, 0);
  }

  return {
    surface() {
      screen();
    },
    title(s, o = {}) {
      const { x = 0.07, y = 0.12, size = 66, at = 0 } = o;
      // The travel line under the letters doubles as the underline.
      write(s, x, y, { ...o, size, at, align: o.align ?? "left" });
    },
    label(s, x, y, o = {}) {
      write(s, x, y, { size: 36, align: "center", ...o });
    },
    node(x, y, r, o = {}) {
      etch(ellipse(X(x), Y(y), r * u, r * u, 16), { dur: 0.25, ...o });
    },
    box(x, y, w, h, o = {}) {
      const a: Pt = [X(x), Y(y)];
      const b: Pt = [X(x + w), Y(y + h)];
      etch([a, [b[0], a[1]], b, [a[0], b[1]], a], { dur: 0.6, ...o });
    },
    link(x1, y1, x2, y2, o = {}) {
      const { bend = 0, at = 0, dur = 0.35, head = true } = o;
      const shaft = curve([X(x1), Y(y1)], [X(x2), Y(y2)], bend, 12);
      const end = shaft.at(-1) as Pt;
      const prev = shaft.at(-2) as Pt;
      const a = Math.atan2(end[1] - prev[1], end[0] - prev[0]);
      const s = 14 * u;
      // The head is drawn without lifting: out to one barb, back, out to the other.
      const barbs: Pt[] = head
        ? [
            [end[0] - Math.cos(a - 0.6) * s, end[1] - Math.sin(a - 0.6) * s],
            end,
            [end[0] - Math.cos(a + 0.6) * s, end[1] - Math.sin(a + 0.6) * s],
          ]
        : [];
      etch([...shaft, ...barbs], { ...o, at, dur });
    },
    store(x, y, w, h, o = {}) {
      // A drum as a stack of boxy rings, one line all the way.
      const [x0, y0, x1, y1] = [X(x), Y(y), X(x + w), Y(y + h)];
      const pts: Pt[] = [];
      const n = 3;
      for (let i = 0; i < n; i++) {
        const a = y0 + ((y1 - y0) * i) / n;
        const b = y0 + ((y1 - y0) * (i + 1)) / n;
        pts.push([x0, a], [x1, a], [x1, b], [x0, b], [x0, a]);
      }
      etch(pts, { dur: 0.9, ...o });
    },
    stat(s, x, y, o = {}) {
      const { at = 0, dur = 1, count, size = 90, sub } = o;
      if (t < at) return;
      const value = count ? counting(t, at, dur, count) + s : s;
      // Numbers are redrawn as they count, so they appear at once; big ones get a frame.
      const gw = write(value, x, y, { at, dur: 0.01, size: size * 0.9, align: "center" });
      if (size >= 80) {
        const pad = 14 * u;
        const bx = X(x) - gw.w / 2 - pad;
        const by = gw.top - pad;
        const bh = gw.base + pad - by;
        etch(
          [
            [bx, by],
            [bx + gw.w + pad * 2, by],
            [bx + gw.w + pad * 2, by + bh],
            [bx, by + bh],
            [bx, by],
          ],
          { at, dur: 0.5 },
        );
      }
      if (!sub) return;
      const up = size * 0.75 * u + gw.over + glyphs(sub, x, y, size * 0.3).under;
      write(sub, x, y - up / H, {
        at: at + 0.3,
        size: size * 0.3,
        align: "center",
      });
    },
    mark(kind, x, y, o = {}) {
      const s = (o.size ?? 30) * u;
      const [cx, cy] = [X(x), Y(y)];
      if (kind === "check")
        etch(
          [
            [cx - s * 0.5, cy],
            [cx - s * 0.1, cy + s * 0.4],
            [cx + s * 0.6, cy - s * 0.5],
          ],
          { dur: 0.3, ...o },
        );
      else
        etch(
          [
            [cx - s * 0.5, cy - s * 0.5],
            [cx + s * 0.5, cy + s * 0.5],
            [cx + s * 0.5, cy - s * 0.5],
            [cx - s * 0.5, cy + s * 0.5],
          ],
          { dur: 0.3, ...o },
        );
    },
    finish() {
      const sp = stylus as { at: number; pt: Pt } | null;
      // The case: glossy red plastic round the screen, drawn over everything.
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.roundRect(side, top, W - side * 2, H - top - bottom, 18 * u);
      const red = ctx.createLinearGradient(0, 0, 0, H);
      red.addColorStop(0, "#E8262B");
      red.addColorStop(0.5, "#C8141B");
      red.addColorStop(1, "#A50D13");
      ctx.fillStyle = red;
      ctx.fill("evenodd");
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 3 * u;
      ctx.beginPath();
      ctx.roundRect(side * 0.35, top * 0.3, W - side * 0.7, H - top * 0.3 - bottom * 0.15, 30 * u);
      ctx.stroke();
      // Hard highlights on the plastic.
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fillRect(side * 0.6, top * 0.35, W * 0.4, 3 * u);
      ctx.fillRect(side * 0.3, H * 0.2, 3 * u, H * 0.3);
      ctx.strokeStyle = "rgba(90,0,0,0.5)";
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.roundRect(side, top, W - side * 2, H - top - bottom, 18 * u);
      ctx.stroke();
      // Knobs that turn with the stylus.
      const [sx, sy] = sp ? sp.pt : [W / 2, H / 2];
      const R = bottom * 0.36;
      for (const [kx, angle] of [
        [side * 1.6, sx / (8 * u)],
        [W - side * 1.6, sy / (8 * u)],
      ] as const) {
        const ky = H - bottom / 2;
        ctx.shadowColor = "rgba(0,0,0,0.4)";
        ctx.shadowBlur = 8 * u;
        ctx.shadowOffsetY = 4 * u;
        const kg = ctx.createRadialGradient(kx - R * 0.3, ky - R * 0.3, 0, kx, ky, R);
        kg.addColorStop(0, "#FFFFFF");
        kg.addColorStop(1, "#CFCFCF");
        ctx.fillStyle = kg;
        ctx.beginPath();
        ctx.arc(kx, ky, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.strokeStyle = "rgba(0,0,0,0.12)";
        ctx.lineWidth = u;
        for (let i = 0; i < 24; i++) {
          const a = angle + (i / 24) * Math.PI * 2;
          trace(ctx, [
            [kx + Math.cos(a) * R * 0.82, ky + Math.sin(a) * R * 0.82],
            [kx + Math.cos(a) * R, ky + Math.sin(a) * R],
          ]);
          ctx.stroke();
        }
      }
      ctx.restore();
      if (sp) {
        ctx.fillStyle = "#2A2B2C";
        ctx.fillRect(sp.pt[0] - 1.5 * u, sp.pt[1] - 1.5 * u, 3 * u, 3 * u);
      }
    },
  };
}

export default {
  id: "etch-sketch",
  name: "Line-drawing toy",
  category: "Hand-drawn",
  make,
} satisfies Style;
