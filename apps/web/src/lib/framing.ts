import type { Bar, Timeline } from "@mockingbird/wire";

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
 * `frame` (apps/daemon/src/mcp.ts) crops it. Undefined when there's no clip.
 */
export function cropOf(tl: Timeline, at: number, shape: number, src: number) {
  const c = tl.clips.find((b) => at >= b.start && at < b.start + b.length) ?? tl.clips.at(-1);
  if (!c) return;
  const { focus, zoom } = framing(c, at - c.start);
  const w = Math.min(1, shape / src) / zoom;
  const h = Math.min(1, src / shape) / zoom;
  return { x: clamp(focus.x - w / 2, 1 - w), y: clamp(focus.y - h / 2, 1 - h), w, h };
}
