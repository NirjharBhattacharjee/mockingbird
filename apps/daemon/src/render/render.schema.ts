import { checkPath } from "../effects/masks.ts";
import type { TrackPoint } from "../inspect/track.ts";
import { area, within } from "../mcp/args.ts";
import { DUCK, type Duck } from "./duck.ts";
import type { Look } from "./types.ts";

/** Render's arguments that need more than mcp/args.ts, checked: a domain's own files can't import that one. */

/** render's `ducking` input, each setting inside sidechaincompress's range. */
export function duckFrom(given: unknown): Duck {
  const d = (given ?? {}) as Record<string, unknown>;
  return {
    threshold: within(d.threshold, 0.000976563, 1, "ducking.threshold", DUCK.threshold),
    ratio: within(d.ratio, 1, 20, "ducking.ratio", DUCK.ratio),
    attack: within(d.attack, 0.01, 2000, "ducking.attack", DUCK.attack),
    release: within(d.release, 0.01, 9000, "ducking.release", DUCK.release),
  };
}

/** An insert's box: an area, and the `path` `track` gives to move it with a subject. */
export function tracked(value: unknown, what: string): NonNullable<Look["box"]> {
  const path = (value as { path?: unknown } | null)?.path;
  if (path === undefined) return area(value, what);
  checkPath(path, `${what}.path`);
  return { ...area(value, what), path: path as TrackPoint[] };
}
