// The camera over the footage, and a corner of it kept as a bubble. The scene
// camera, for layers a page draws itself, is in scene.ts.

import { type CameraMove, cameraAt, depthScale } from "./camera.ts";
import type { Core } from "./core.ts";
import type { Light } from "./light.ts";
import { alpha, clamp, expo, lerp, presence, spring } from "./math.ts";

export function footage({ ctx, t, m, W, H, u, T, layer, fade }: Core, { drop }: Light) {
  type Area = { x: number; y: number; w: number; h: number };
  type Punch = { at: number; zoom?: number; hold?: number };
  type Shake = { at: number; amount?: number };
  /** Glide to a point (0-1 of the area) at a zoom, hold, and glide back: a screen recording's "look here". */
  type Move = { at: number; out: number; x: number; y: number; zoom: number };

  /**
   * Redraw the footage (or one area of it, like a split's half) through a
   * camera that never sits still: each cut is a new framing (jump cuts on a
   * single take read as edits), every shot drifts in slowly, punches spring
   * in on the words that matter, hits shake, and each cut lands with a
   * zoom blur. `presets` are the scene camera's named moves (see `view`),
   * laid over all of that.
   */
  function camera({
    area = { x: 0, y: 0, w: W, h: H } as Area,
    focus = { x: 0.5, y: 0.42 },
    cuts = [] as number[],
    framings = [1.0, 1.16, 1.06, 1.24],
    punches = [] as Punch[],
    shakes = [] as Shake[],
    moves = [] as Move[],
    presets = [] as CameraMove[],
    drift = 0.045,
  } = {}) {
    const still = {
      zoom: 1,
      project: (x: number, y: number) => ({ x: area.x + x * area.w, y: area.y + y * area.h }),
    };
    if (!m.video) return still;
    let shot = 0;
    while (shot < cuts.length && t >= (cuts[shot] as number)) shot++;
    const start = shot ? (cuts[shot - 1] as number) : 0;
    const end = shot < cuts.length ? (cuts[shot] as number) : m.duration;
    let zoom = framings[shot % framings.length] as number;
    zoom *= 1 + drift * clamp((t - start) / Math.max(0.5, end - start));
    for (const p of punches) {
      const hold = p.hold ?? 1.2;
      if (t < p.at || t > p.at + hold + 0.6) continue;
      const into = spring(t, { from: 0, to: 1, start: p.at, stiffness: 220, damping: 18 });
      const out = expo((t - (p.at + hold)) / 0.5);
      zoom *= 1 + ((p.zoom ?? 1.3) - 1) * into * (1 - (t > p.at + hold ? out : 0));
    }
    // Alternate the focus a little between shots, as a second camera angle would.
    let fx = focus.x + (shot % 2 ? 0.04 : -0.02) * (shot ? 1 : 0);
    let fy = focus.y;
    // A glide there and back on the spring, so it has weight: it eases off
    // with a hint of overshoot instead of stopping on a curve (#274).
    for (const mv of moves) {
      if (t < mv.at || t > mv.out + 1.5) continue;
      const there = spring(t, { start: mv.at, stiffness: 40, damping: 11 });
      // Back from 0.6 s before out, or halfway for a shorter move, so it gets there first.
      const back = spring(t, {
        start: Math.max(mv.out - 0.6, (mv.at + mv.out) / 2),
        stiffness: 40,
        damping: 11,
      });
      const b = clamp(there - back, 0, 1.1);
      zoom = lerp(zoom, mv.zoom, b);
      fx = lerp(fx, mv.x, b);
      fy = lerp(fy, mv.y, b);
    }
    const cam = cameraAt(t, { moves: presets, shakes });
    // The footage is the subject, at depth 0: a dolly in (push-in) grows it,
    // and a dolly zoom holds it. Never wider than the footage itself.
    zoom = Math.max(1, zoom * depthScale(0, cam));
    fx += cam.x;
    fy += cam.y;
    const sx = cam.sx * u;
    const sy = cam.sy * u;
    const roll = cam.roll;
    // Bigger by what the shake and roll would otherwise uncover at the edges.
    const over =
      1 + (Math.abs(sx) + Math.abs(sy)) / Math.min(area.w, area.h) + Math.abs(roll) * 1.2;
    const draw = (z: number, a = 1) => {
      // The source rectangle is the area shrunk by z around the focus, kept inside the area.
      const sw = area.w / z;
      const sh = area.h / z;
      const x0 = clamp(area.x + area.w * fx - sw / 2, area.x, area.x + area.w - sw);
      const y0 = clamp(area.y + area.h * fy - sh / 2, area.y, area.y + area.h - sh);
      layer(() => {
        fade(a);
        ctx.beginPath();
        ctx.rect(area.x, area.y, area.w, area.h);
        ctx.clip();
        ctx.translate(area.x + area.w / 2 + sx, area.y + area.h / 2 + sy);
        ctx.rotate(roll);
        ctx.scale(over, over);
        ctx.drawImage(m.video, x0, y0, sw, sh, -area.w / 2, -area.h / 2, area.w, area.h);
      });
    };
    draw(zoom);
    // Zoom blur for the first 0.14 s of a shot: faint, larger copies on top.
    const since = t - start;
    if (shot && since < 0.14) {
      const k = 1 - since / 0.14;
      for (let i = 1; i <= 3; i++) draw(zoom * (1 + 0.035 * i * k), 0.22 * k);
    }
    // Where a point of the footage (0-1 of the area) is on the canvas this frame, to pin marks to it.
    const sw = area.w / zoom;
    const sh = area.h / zoom;
    const x0 = clamp(area.x + area.w * fx - sw / 2, area.x, area.x + area.w - sw);
    const y0 = clamp(area.y + area.h * fy - sh / 2, area.y, area.y + area.h - sh);
    return {
      zoom,
      // Through the same shake, roll and scale the footage is drawn with.
      project: (x: number, y: number) => {
        const lx = ((area.x + x * area.w - x0) / sw - 0.5) * area.w * over;
        const ly = ((area.y + y * area.h - y0) / sh - 0.5) * area.h * over;
        const [c, s] = [Math.cos(roll), Math.sin(roll)];
        return {
          x: area.x + area.w / 2 + sx + lx * c - ly * s,
          y: area.y + area.h / 2 + sy + lx * s + ly * c,
        };
      },
    };
  }

  /**
   * Part of the footage (say the webcam corner, 0-1 of the frame) redrawn as
   * a rounded bubble with a lit edge and a shadow, so it survives the
   * camera zooming past it.
   */
  function pip({
    src,
    x,
    y,
    w,
    h,
    r = 28,
    at = 0,
    out = Infinity,
  }: {
    src: Area;
    x: number;
    y: number;
    w: number;
    h: number;
    r?: number;
    at?: number;
    out?: number;
  }) {
    const a = presence(t, at, out, 0.5, 0.4);
    if (!a || !m.video) return;
    // Crop the source to the bubble's shape, from its middle.
    let sw = src.w * W;
    let sh = src.h * H;
    if (sw / sh > w / h) sw = (sh * w) / h;
    else sh = (sw * h) / w;
    const sx = src.x * W + (src.w * W - sw) / 2;
    const sy = src.y * H + (src.h * H - sh) / 2;
    layer(() => {
      const s = lerp(0.9, 1, a);
      fade(a);
      ctx.translate(x + w / 2, y + h / 2);
      ctx.scale(s, s);
      ctx.translate(-w / 2, -h / 2);
      drop(18, 50, "rgba(0,0,0,0.5)");
      ctx.fillStyle = "#000";
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, r * u);
      ctx.fill();
      ctx.shadowColor = "transparent";
      layer(() => {
        ctx.clip();
        ctx.drawImage(m.video, sx, sy, sw, sh, 0, 0, w, h);
      });
      const edge = ctx.createLinearGradient(0, 0, w, h);
      edge.addColorStop(0, alpha(T.accent, 0.9));
      edge.addColorStop(1, alpha(T.accent2, 0.4));
      ctx.strokeStyle = edge;
      ctx.lineWidth = 3 * u;
      ctx.stroke();
    });
  }

  return { camera, pip };
}
