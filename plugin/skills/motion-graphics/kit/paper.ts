// The editor reel's paper (#255): the torn frame, its tape, and stickers.

import { PAPER, TAPE } from "../assets.ts";
import { noise } from "./camera.ts";
import type { Core } from "./core.ts";
import type { Light } from "./light.ts";
import { type Box, easeIn, hash, lerp, type Pt, presence, spring } from "./math.ts";
import { picture } from "./page.ts";

export function paperPieces({ ctx, t, W, H, u, T, font, layer, fade }: Core, { drop }: Light) {
  /** A ragged edge: points along a straight line from a to b, nudged across it by up to `rough` px. */
  const torn = (a: Pt, b: Pt, rough: number, seed: number): Pt[] => {
    const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (9 * u)));
    const [nx, ny] = [-(b[1] - a[1]), b[0] - a[0]];
    const len = Math.hypot(nx, ny) || 1;
    return Array.from({ length: n + 1 }, (_, i) => {
      const f = i / n;
      const k = (noise(i * 0.35, seed) * 0.7 + (hash(i + seed * 31) - 0.5) * 0.6) * rough;
      return [lerp(a[0], b[0], f) + (nx / len) * k, lerp(a[1], b[1], f) + (ny / len) * k] as Pt;
    });
  };

  /**
   * Torn paper round a window onto what's under it (the footage, say): paper
   * fills `pad` units outside the box, its inner edge ragged and shadowed,
   * with tape on two corners. It slides up and settles from `at`.
   */
  function tornFrame({
    x,
    y,
    w,
    h,
    at = 0,
    out = Infinity,
    pad = 34,
    tilt = -0.02,
    seed = 3,
  }: Box & { at?: number; out?: number; pad?: number; tilt?: number; seed?: number }) {
    const a = presence(t, at, out, 0.5, 0.3);
    if (!a) return;
    const P = pad * u;
    const rough = 7 * u;
    const inner = [
      ...torn([x, y], [x + w, y], rough, seed),
      ...torn([x + w, y], [x + w, y + h], rough, seed + 1),
      ...torn([x + w, y + h], [x, y + h], rough, seed + 2),
      ...torn([x, y + h], [x, y], rough, seed + 3),
    ];
    const outer = [
      ...torn([x - P, y - P], [x + w + P, y - P], rough * 1.4, seed + 4),
      ...torn([x + w + P, y - P], [x + w + P, y + h + P], rough * 1.4, seed + 5),
      ...torn([x + w + P, y + h + P], [x - P, y + h + P], rough * 1.4, seed + 6),
      ...torn([x - P, y + h + P], [x - P, y - P], rough * 1.4, seed + 7),
    ];
    const rise = spring(t, { from: 60 * u, to: 0, start: at, stiffness: 140, damping: 14 });
    layer(() => {
      fade(a);
      ctx.translate(x + w / 2, y + h / 2 + rise);
      ctx.rotate(tilt * (1 - a * 0.3));
      ctx.translate(-(x + w / 2), -(y + h / 2));
      const path = () => {
        ctx.beginPath();
        for (const ring of [outer, inner]) {
          for (const [i, [px, py]] of ring.entries()) i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          ctx.closePath();
        }
      };
      // The sheet, casting a shadow onto the background, with a hole torn in it.
      layer(() => {
        drop(14, 30, "rgba(0,0,0,0.4)");
        path();
        ctx.fillStyle = ctx.createPattern(picture(PAPER), "repeat");
        ctx.fill("evenodd");
      });
      // The torn edge throws a little shadow into the window too.
      layer(() => {
        ctx.beginPath();
        for (const [i, [px, py]] of inner.entries()) i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        ctx.closePath();
        ctx.clip();
        // Soft by a shadow, not ctx.filter, which blurs the whole frame every
        // frame: the edge is stroked far off the canvas and only its shadow
        // lands here, inside the clip.
        // As soften() does: the offset is in canvas pixels, whatever the transform.
        const far = (W + H) * 4;
        const m0 = ctx.getTransform();
        ctx.shadowColor = "rgba(0,0,0,0.35)";
        ctx.shadowBlur = 8 * u * Math.hypot(m0.a, m0.b);
        ctx.shadowOffsetX = far;
        ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e - far, m0.f);
        ctx.beginPath();
        for (const [i, [px, py]] of inner.entries()) i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        ctx.closePath();
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 6 * u;
        ctx.stroke();
      });
      tape(x - P * 0.4, y - P * 0.2, -0.6);
      tape(x + w + P * 0.4, y + h + P * 0.2, -0.5);
    });
  }

  /** A strip of masking tape centred at (x, y), turned by `angle`. */
  function tape(x: number, y: number, angle = -0.5, width = 150) {
    const img = picture(TAPE);
    const tw = width * u;
    const th = (tw * img.height) / img.width;
    layer(() => {
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(img, -tw / 2, -th / 2, tw, th);
    });
  }

  /**
   * A sticker: a picture (`path`, loaded with picture()) or a word, on a
   * white die-cut border with a shadow, that pops in on a spring with a
   * slight turn. `w` is its width in units.
   */
  function sticker({
    path,
    text,
    x,
    y,
    w = 260,
    at,
    out = Infinity,
    tilt = 0.08,
    color = T.accent,
    ink = T.onAccent,
  }: {
    path?: string;
    text?: string;
    x: number;
    y: number;
    w?: number;
    at: number;
    out?: number;
    tilt?: number;
    color?: string;
    ink?: string;
  }) {
    if (t < at || t > out + 0.25) return;
    const pop = spring(t, { start: at, stiffness: 260, damping: 13 });
    const leave = t > out ? easeIn((t - out) / 0.25) : 0;
    const k = pop * (1 - leave);
    if (k <= 0.001) return;
    const W0 = w * u;
    layer(() => {
      ctx.translate(x, y);
      ctx.rotate(tilt * (2 - pop));
      ctx.scale(k, k);
      const border = 10 * u;
      if (path) {
        const img = picture(path);
        const H0 = (W0 * img.height) / img.width;
        layer(() => {
          drop(10, 24, "rgba(0,0,0,0.35)");
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.roundRect(
            -W0 / 2 - border,
            -H0 / 2 - border,
            W0 + 2 * border,
            H0 + 2 * border,
            18 * u,
          );
          ctx.fill();
        });
        ctx.drawImage(img, -W0 / 2, -H0 / 2, W0, H0);
        return;
      }
      // font() scales by u itself, so the size is in units, like w.
      ctx.font = font(w / Math.max(3, (text ?? "").length * 0.62), 900);
      const tw = ctx.measureText(text ?? "").width;
      const th = W0 * 0.42;
      layer(() => {
        drop(10, 24, "rgba(0,0,0,0.35)");
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.roundRect(
          -tw / 2 - 28 * u - border,
          -th / 2 - border,
          tw + 56 * u + 2 * border,
          th + 2 * border,
          th,
        );
        ctx.fill();
      });
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(-tw / 2 - 28 * u, -th / 2, tw + 56 * u, th, th);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text ?? "", 0, 2 * u);
    });
  }

  /** The paper texture, for a page's own collage board or cards. */
  const paper = () => picture(PAPER);

  return { paper, tornFrame, tape, sticker };
}
