import type { Area, Bar, Timeline } from "@mockingbird/wire";
import { clipAt, shownFrom } from "./clip-at.ts";

const smooth = (u: number) => u * u * (3 - 2 * u);

/** Clip `c`'s focus and zoom `t` seconds into it: packages/timeline's `framing`, which the page can't import. */
function framing(c: Bar, t: number) {
  let at = 0;
  let now = { focus: c.focus ?? { x: 0.5, y: 0.5 }, zoom: c.zoom ?? 1 };
  for (const m of c.moves ?? []) {
    const next = { focus: m.focus ?? now.focus, zoom: m.zoom ?? now.zoom };
    if (t < m.at) {
      const raw = Math.min(1, Math.max(0, (t - at) / (m.at - at)));
      const u = m.ease === "linear" ? raw : smooth(raw);
      const mix = (a: number, b: number) => a + (b - a) * u;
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

const clamp = (v: number, hi: number) => Math.min(Math.max(v, 0), Math.max(hi, 0));

/**
 * The part of the source the render shows at the timeline's moment `at`,
 * from 0 to 1 of the source's width and height, for a source of width over
 * height `src` in a render of `shape`: the widest window of the render's
 * shape around the clip's focus, made smaller by its zoom, as the engine's
 * `frame` (apps/daemon/src/render/camera.ts) crops it. Undefined when there's no clip.
 */
export function cropOf(tl: Timeline, at: number, shape: number, src: number) {
  const c = clipAt(tl.clips, at);
  if (!c) return;
  const { focus, zoom } = framing(c, at - shownFrom(c));
  // A `contain` clip's window has its source's own shape.
  const of = c.fit ? src : shape;
  const w = Math.min(1, of / src) / zoom;
  const h = Math.min(1, src / of) / zoom;
  return { x: clamp(focus.x - w / 2, 1 - w), y: clamp(focus.y - h / 2, 1 - h), w, h };
}

/** Where in the render (`box`) a part of the source (`crop`) shows, each from 0 to 1 of its width and height. */
export type View = { box: Area; crop: Area; around?: string };

/**
 * `area` of a source of width over height `src`, cut to a box of width over
 * height `to` around its middle: the engine's `fill`
 * (apps/daemon/src/render/camera.ts), which scales the area to cover the box.
 */
function fill(area: Area, src: number, to: number): Area {
  const w = Math.min(area.w, (area.h * to) / src);
  const h = Math.min(area.h, (area.w * src) / to);
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/**
 * What the render shows at the timeline's moment `at`, for a source of width
 * over height `src` in a render of `shape`: one view of the whole render
 * (`cropOf`), or with a split (#633) its top and bottom halves, each its area
 * of the source filled into it. Undefined when there's no clip.
 */
export function viewsOf(tl: Timeline, at: number, shape: number, src: number): View[] | undefined {
  if (tl.split) {
    // Every clip is first cut to the first clip's shape around its middle, as the engine brings
    // a split's clips to one size; the areas are of that picture.
    const first = tl.split.aspect ?? src;
    const [w, h] = [Math.min(1, first / src), Math.min(1, src / first)];
    const of = (a: Area) => {
      // A half is as wide as the render and half as tall.
      const f = fill(a, first, shape * 2);
      return { x: (1 - w) / 2 + f.x * w, y: (1 - h) / 2 + f.y * h, w: f.w * w, h: f.h * h };
    };
    return [
      { box: { x: 0, y: 0, w: 1, h: 0.5 }, crop: of(tl.split.top) },
      { box: { x: 0, y: 0.5, w: 1, h: 0.5 }, crop: of(tl.split.bottom) },
    ];
  }
  const crop = cropOf(tl, at, shape, src);
  if (!crop) return;
  const c = clipAt(tl.clips, at);
  if (!c?.fit) return [{ box: { x: 0, y: 0, w: 1, h: 1 }, crop }];
  const [w, h] = [Math.min(1, src / shape), Math.min(1, shape / src)];
  const box = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  return [{ box, crop, around: c.background ?? "#000000" }];
}

/** Views that show the whole source in the whole render, as most renders do. */
export const whole = (v: View[]) =>
  v.length === 1 && !!v[0] && [v[0].box, v[0].crop].every((a) => a.w >= 0.999 && a.h >= 0.999);
