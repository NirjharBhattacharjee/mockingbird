import type { Grid } from "../inspect/probe.ts";
import { opened } from "./camera.ts";
import type { Clip } from "./types.ts";

/** How far past its source's end a clip may ask for, as the workspace's hand check allows. */
const PAST_END = 0.05;

/** Whether `c` asks for more than a rounding's worth past its source's `seconds` (0 when unknown). */
export const tooFar = (c: Clip, seconds: number) =>
  seconds > 0 && (opened(c).to > seconds + PAST_END || c.from >= seconds);

/** `n` is the clip's number in the edit, from 1. */
export function pastEnd(c: Clip, path: string, seconds: number, n: number): Error {
  const to = opened(c).to;
  const needs = c.to < to ? "with an L cut needs sound until" : "ends at";
  return new Error(`Clip ${n} ${needs} ${to}s, after the end of ${c.path ?? path} (${seconds}s).`);
}

/**
 * Refuses a clip that asks a hair past its source's end and, once clamped
 * there, has nothing left: less than a frame of video at `rate` once it's sped
 * up, which ffmpeg drops or fails on (#1063; off a grid, the held one does),
 * or none of a J or L cut's sound (#904).
 */
export function checkLeft(
  c: Clip,
  path: string,
  { seconds, grid }: { seconds: number; grid?: Grid },
  rate: number,
  n: number,
): void {
  if (!seconds || opened(c).to <= seconds) return;
  // To the millisecond a project's times are rounded to. A slowed clip needs a frame of its source.
  const speed = Math.max(1, c.speed ?? 1);
  const frameless = grid && (seconds - c.from) / speed + 1e-3 < 1 / rate;
  if (frameless || (c.sound?.from ?? 0) >= seconds) throw pastEnd(c, path, seconds, n);
}
