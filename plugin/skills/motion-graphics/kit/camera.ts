// The camera's maths (#274): noise, shakes, moves and the parallax projection.

import { hash, spring } from "./math.ts";

/**
 * Smooth noise in [-1, 1] for any x: hashed values at whole numbers, eased
 * between. Seeded and free of Math.random, so every render draws the same
 * frames. Wander a little with it rather than wobble on a sine.
 */
export function noise(x: number, seed = 0) {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash(i + seed * 1013.7) * 2 - 1;
  const b = hash(i + 1 + seed * 1013.7) * 2 - 1;
  return a + (b - a) * f * f * (3 - 2 * f);
}

/**
 * A hit's shake at `t`, from `at`: noise that fades out as the square of
 * what's left (Eiserloh's "trauma"), in units (a pixel at 1080), plus a
 * little roll in radians. Zero outside [at, at + dur].
 */
export function shake(t: number, at: number, { amount = 18, dur = 0.5, freq = 24, seed = 1 } = {}) {
  const d = t - at;
  if (d < 0 || d > dur) return { x: 0, y: 0, roll: 0 };
  const k = (1 - d / dur) ** 2;
  return {
    x: noise(d * freq, seed) * amount * k,
    y: noise(d * freq, seed + 1) * amount * k,
    roll: noise(d * freq, seed + 2) * 0.0012 * amount * k,
  };
}

/** A handheld camera's drift at `t`: a slow wander plus a faster tremor, in units and radians. */
export function handheld(t: number, amount = 1, seed = 7) {
  return {
    x: (noise(t * 0.6, seed) * 14 + noise(t * 2.3, seed + 3) * 3) * amount,
    y: (noise(t * 0.5, seed + 1) * 10 + noise(t * 2.1, seed + 4) * 3) * amount,
    roll: noise(t * 0.4, seed + 5) * 0.008 * amount,
  };
}

/** The camera's moves Claude picks from, each with a strength and a duration. */
export type Preset =
  | "push-in"
  | "dolly"
  | "crash-zoom"
  | "whip-pan"
  | "orbit"
  | "handheld"
  | "dolly-zoom";
export type CameraMove = { preset: Preset; at: number; dur?: number; strength?: number };
/**
 * Where the camera is: `x`, `y` shift what it looks at (0-1 of the frame),
 * `sx`, `sy` shake it in units, `zoom` scales, `roll` turns (radians), and
 * `z` dollies it toward the scene (depth units, see `project`).
 */
export type Cam = {
  x: number;
  y: number;
  sx: number;
  sy: number;
  zoom: number;
  roll: number;
  z: number;
};
export const REST: Cam = { x: 0, y: 0, sx: 0, sy: 0, zoom: 1, roll: 0, z: 0 };

/**
 * How far a move has gone at `t`: a spring released at `at` that settles in
 * about `dur` seconds. `zeta` under 1 overshoots: crash zooms land with a
 * bounce, pushes barely.
 */
function settle(t: number, at: number, dur: number, zeta: number) {
  const stiffness = (7 / dur) ** 2;
  return spring(t, { start: at, stiffness, damping: 2 * zeta * Math.sqrt(stiffness) });
}

/** One move's share of the camera at `t`, laid over `cam`. At rest before `at`. */
export function move(t: number, mv: CameraMove, cam: Cam = REST): Cam {
  const s = mv.strength ?? 1;
  const dur = mv.dur ?? 1.6;
  if (t < mv.at) return cam;
  const c = { ...cam };
  switch (mv.preset) {
    case "push-in":
      // A dolly in, not a zoom: near layers grow more than far ones.
      c.z += 0.12 * s * settle(t, mv.at, dur, 0.95);
      break;
    case "dolly":
      c.x += 0.07 * s * settle(t, mv.at, dur, 0.95);
      break;
    case "crash-zoom":
      c.zoom *= 1 + 0.45 * s * settle(t, mv.at, dur, 0.45);
      break;
    case "whip-pan":
      c.x += 0.5 * s * settle(t, mv.at, dur, 0.7);
      break;
    case "orbit": {
      const p = settle(t, mv.at, dur, 0.95);
      c.x += 0.09 * s * p;
      c.roll += 0.02 * s * p;
      c.zoom *= 1 + 0.05 * s * Math.sin(Math.PI * Math.min(1, p));
      break;
    }
    case "handheld": {
      if (t > mv.at + (mv.dur ?? Number.POSITIVE_INFINITY)) break;
      const h = handheld(t - mv.at, s);
      c.sx += h.x;
      c.sy += h.y;
      c.roll += h.roll;
      break;
    }
    case "dolly-zoom": {
      // The camera moves in while the lens widens: the subject (depth 0) holds
      // its size, and everything behind it stretches away.
      const z = 0.4 * s * settle(t, mv.at, dur, 0.95);
      c.z += z;
      c.zoom *= 1 - z;
      break;
    }
  }
  return c;
}

/** Every move, handheld drift and shake at `t`, laid over each other. */
export function cameraAt(
  t: number,
  { moves = [] as CameraMove[], shakes = [] as { at: number; amount?: number }[], seed = 1 } = {},
): Cam {
  let cam = REST;
  for (const mv of moves) cam = move(t, mv, cam);
  for (const [i, s] of shakes.entries()) {
    const k = shake(t, s.at, { amount: s.amount, seed: seed + i * 17 });
    cam = { ...cam, sx: cam.sx + k.x, sy: cam.sy + k.y, roll: cam.roll + k.roll };
  }
  return cam;
}

/**
 * How much the camera scales a layer `depth` away: the lens's zoom scales
 * every layer alike, and dollying in (`z`) grows near layers more than far.
 */
export const depthScale = (depth: number, cam: Cam) =>
  (cam.zoom * (1 + depth)) / Math.max(0.05, 1 + depth - cam.z);

/**
 * Where a point (x, y in pixels) on a layer `depth` away lands through
 * `cam`, in a frame W x H with unit `u`. At rest every layer is where it was
 * drawn. Depth 0 is the subject's plane; 1 is as far behind it again, so a
 * pan or dolly moves it half as much; -0.5 is in front and moves twice as
 * much. That difference is the parallax.
 */
export function project(
  x: number,
  y: number,
  depth: number,
  cam: Cam,
  W: number,
  H: number,
  u = 1,
) {
  const scale = depthScale(depth, cam);
  const k = 1 / Math.max(0.05, 1 + depth);
  const cx = W / 2;
  const cy = H / 2;
  const dx = (x - cx - cam.x * W * k) * scale + cam.sx * u;
  const dy = (y - cy - cam.y * H * k) * scale + cam.sy * u;
  const [c, s] = [Math.cos(cam.roll), Math.sin(cam.roll)];
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c, scale };
}
