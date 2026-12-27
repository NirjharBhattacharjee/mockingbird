import { createHash } from "node:crypto";
import { lengthOf, type Project } from "@mockingbird/timeline";
import { drawn, type Mask } from "../effects/masks.ts";
import type { TrackPoint } from "../inspect/track.ts";

/**
 * A grade's mask on the colour tab's still (#917). The render draws it on the
 * framed clip; the still is the whole source, so the mask is mapped back
 * through the crop, punch-in and moves the clip has at that moment.
 */

export type { Mask };

type Clip = Project["clips"][number];
type View = {
  mask: Mask;
  clip: Pick<Clip, "from" | "to" | "speed" | "focus" | "zoom" | "moves">;
  /** Width over height of the clip's source, and of the picture the render frames it to. */
  source: number;
  out: number;
};

// ponytail: one entry per distinct masked clip for the server's life; cap it (LRU) if that ever shows.
const views = new Map<string, View>();

/** The `mask` a still's address carries for `view`: a short name, a tracked path being too long for one. */
export function keptMask(view: View): string {
  const id = createHash("sha256").update(JSON.stringify(view)).digest("hex").slice(0, 16);
  views.set(id, view);
  return id;
}

const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** `points`' value at `t`, linear between them and held past the ends, as `along` has it. */
function on(points: TrackPoint[], key: "x" | "y", t: number): number {
  const i = points.findIndex((p) => p.at > t);
  if (i === 0) return (points[0] as TrackPoint)[key];
  if (i < 0) return (points.at(-1) as TrackPoint)[key];
  const [a, b] = [points[i - 1] as TrackPoint, points[i] as TrackPoint];
  return a[key] + ((b[key] - a[key]) * (t - a.at)) / Math.max(b.at - a.at, 1e-3);
}

/** The clip's focus and zoom `t` seconds into it, as camera.ts `moving` works them out. */
function camera(clip: View["clip"], t: number) {
  let at = 0;
  let now = { focus: clip.focus ?? { x: 0.5, y: 0.5 }, zoom: clip.zoom ?? 1 };
  for (const m of clip.moves ?? []) {
    const next = { focus: m.focus ?? now.focus, zoom: m.zoom ?? now.zoom };
    if (t < m.at) {
      const u = within((t - at) / Math.max(m.at - at, 1e-3), 0, 1);
      const k = m.ease === "linear" ? u : u * u * (3 - 2 * u);
      const mix = (a: number, b: number) => a + (b - a) * k;
      return {
        focus: { x: mix(now.focus.x, next.focus.x), y: mix(now.focus.y, next.focus.y) },
        zoom: mix(now.zoom, next.zoom),
      };
    }
    at = m.at;
    now = next;
  }
  return now;
}

/** `view`'s mask on the source frame at `t` seconds of the source. */
function onSource({ mask, clip, source, out }: View, t: number): Mask {
  const length = lengthOf(clip as Clip);
  const since = within((t - clip.from) / (clip.speed ?? 1), 0, length);
  const { focus, zoom } = camera(clip, since);
  // The part of the source in the picture, in 0-1 of the source.
  const w = Math.min(1, out / source) / zoom;
  const h = Math.min(1, source / out) / zoom;
  const x = within(focus.x - w / 2, 0, 1 - w);
  const y = within(focus.y - h / 2, 0, 1 - h);
  const box = { x: mask.x ?? 0, y: mask.y ?? 0, w: mask.w ?? 1, h: mask.h ?? 1 };
  if (mask.end) {
    const k = within(since / Math.max(length, 1e-3), 0, 1);
    for (const key of ["x", "y", "w", "h"] as const) box[key] += (mask.end[key] - box[key]) * k;
  }
  if (mask.path?.length) {
    const s = since * (clip.speed ?? 1);
    Object.assign(box, { x: on(mask.path, "x", s), y: on(mask.path, "y", s) });
    Object.assign(box, { w: mask.w ?? 0.2, h: mask.h ?? 0.2 });
  }
  return {
    shape: mask.shape,
    invert: mask.invert,
    feather: (mask.feather ?? 0) * w,
    x: x + box.x * w,
    y: y + box.y * h,
    w: box.w * w,
    h: box.h * h,
    points: mask.points?.map(([u, v]) => [x + u * w, y + v * h]),
  };
}

/**
 * `grade` (ending in RGB) as a graph that puts it only inside the mask `id`
 * names, on the source frame at `t`, `width` wide. Undefined for no such mask.
 */
export function inMask(id: string | null, t: number, width: number, grade: string) {
  const view = id ? views.get(id) : undefined;
  if (!view) return;
  const mask = drawn(onSource(view, t), { width, height: 0, fps: 1, length: 1 });
  return (
    `split=3[mk][me][mt];[me]${grade},format=gbrp[mf];[mk]format=gbrp[mb];` +
    `[mt]format=gray,${mask},mergeplanes=0x000000:gbrp[mm];[mb][mf][mm]maskedmerge`
  );
}
