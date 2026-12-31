import { oklabRgb } from "./grade";
import { colourAt, type Rgb } from "./hive";
import type { Palette } from "./hive-paint";
import {
  BAND,
  BANDS,
  chroma,
  FIELD,
  H,
  LAYER,
  LEFT,
  levelAt,
  levelsOf,
  luma,
  PAD,
  type Px,
  type Scope,
  SPREAD,
  TALL,
  targets,
  traceOf,
  W,
} from "./scopes";

/**
 * Draws a scope (`scopes.ts`) on a canvas: light on the page's own ground, over a resting hexagon.
 * Lengths are the page's pixels at full size. A trace is worked out as strengths and coloured here;
 * the colour and strength of its light are pure, so a unit test can check them.
 */

/** Red, yellow, green, cyan, blue and magenta, as the Hex page has them at its corners. */
export const cornersOf = (light: boolean): Rgb[] =>
  [90, 150, 210, 270, 330, 30].map((degrees) => {
    const a = (degrees * Math.PI) / 180;
    return colourAt(0, Math.cos(a), Math.sin(a), light);
  });

const GREY: Rgb = [122, 126, 150];
/** What the wave is where the picture has no colour. */
const PALE: Record<"dark" | "light", Rgb> = { dark: [186, 194, 222], light: [120, 124, 146] };

/** Degrees round the vectorscope, turned a little so blue's target doesn't wrap. */
const turned = (cb: number, cr: number) => ((Math.atan2(cr, cb) * 180) / Math.PI + 370) % 360;

/** The angle each corner's 75% target really has, going round, with its place in the corners. */
const RING = (
  [
    [4, 0, 0, 191],
    [5, 191, 0, 191],
    [0, 191, 0, 0],
    [1, 191, 191, 0],
    [2, 0, 191, 0],
    [3, 0, 191, 191],
  ] as const
).map(([corner, r, g, b]) => ({ corner, at: turned(...chroma(r, g, b)) }));

/** Writes into `out` the colour at (cb, cr) of the vectorscope: the targets' hues, grey in the middle. */
export function hueRound(cb: number, cr: number, corners: Rgb[], out: Rgb): Rgb {
  const a = turned(cb, cr);
  let i = RING.length - 1;
  while (i > 0 && (RING[i]?.at as number) > a) i--;
  if ((RING[0]?.at as number) > a) i = RING.length - 1;
  const from = RING[i] as (typeof RING)[number];
  const to = RING[(i + 1) % RING.length] as (typeof RING)[number];
  const t = ((a - from.at + 360) % 360) / ((to.at - from.at + 360) % 360);
  const p = corners[from.corner] as Rgb;
  const q = corners[to.corner] as Rgb;
  const grey = 1 - Math.min(1, Math.hypot(cb, cr) * 5) ** 0.7;
  for (let n = 0; n < 3; n++) {
    const hue = (p[n] as number) + ((q[n] as number) - (p[n] as number)) * t;
    out[n] = hue + ((GREY[n] as number) - hue) * grey;
  }
  return out;
}

/**
 * Writes into `out` the colour of the wave where the picture's mean is (r, g, b): pale for a grey,
 * and towards the full colour of its hue the more colour it has for its brightness.
 */
export function ownColour(
  r: number,
  g: number,
  b: number,
  corners: Rgb[],
  light: boolean,
  out: Rgb,
): Rgb {
  const y = luma(r, g, b);
  // As `chroma` has it, without a pair made for every pixel of the trace.
  const cb = (b / 255 - y) / 1.8556;
  const cr = (r / 255 - y) / 1.5748;
  const d = Math.hypot(cb, cr);
  const t = Math.min(1, (d / (y + 0.09)) * 4);
  hueRound((cb / (d || 1)) * 0.3, (cr / (d || 1)) * 0.3, corners, out);
  const pale = PALE[light ? "light" : "dark"];
  for (let n = 0; n < 3; n++)
    out[n] = (pale[n] as number) + ((out[n] as number) - (pale[n] as number)) * t;
  return out;
}

/** The sky's blue from the bottom of the field (`up` -1) to the top (1). */
export function skyAt(up: number, light: boolean): Rgb {
  const L = (light ? 0.62 : 0.7) + (light ? 0.1 : 0.2) * up;
  const C = (light ? 0.1 : 0.075) * (1 - 0.3 * Math.abs(up));
  const h = ((light ? 235 : 222 - up * 18) * Math.PI) / 180;
  return oklabRgb(Math.min(0.97, Math.max(0.2, L)), C * Math.cos(h), C * Math.sin(h)).map(
    (c) => c * 255,
  ) as Rgb;
}

/** About the light at the middle of one pixel of a picture 512 wide, in each scope. */
export const LONE = { waveform: 0.0055, parade: 0.0016, vectorscope: 0.0004 } as const;
/**
 * How solid a trace is where `v` of light falls: a lot fills up, and a little already shows, so
 * a highlight one pixel big (`lone`) isn't lost.
 */
export const strength = (v: number, lone: number) =>
  Math.max(1 - Math.exp(-1.5 * v ** 0.62), 0.3 * (1 - Math.exp(-v / lone)));
/** How far to white a trace goes where light piles up; never on a light ground. */
export const whiteness = (v: number, light: boolean) =>
  light ? 0 : Math.min(1, Math.max(0, (v - 1.6) / 9)) ** 0.7 * 0.55;

/** How far the glow spreads, in the page's pixels. */
const GLOW = 5;

const css = ([r, g, b]: Rgb, a = 1) => `rgb(${r | 0} ${g | 0} ${b | 0} / ${a})`;
const make = (width: number, height: number) =>
  Object.assign(document.createElement("canvas"), { width, height });

type Corner = [number, number];
/** A closed shape through `points`, its corners rounded by `r`. */
function rounded(c: CanvasRenderingContext2D, points: Corner[], r: number) {
  const n = points.length;
  const half = (a: Corner, b: Corner): Corner => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  c.beginPath();
  c.moveTo(...half(points[n - 1] as Corner, points[0] as Corner));
  for (let i = 0; i < n; i++) {
    const at = points[i] as Corner;
    c.arcTo(...at, ...half(at, points[(i + 1) % n] as Corner), r);
  }
  c.closePath();
}

/** The hexagon on its side, as wide as the field. */
function long(): Corner[] {
  const s = TALL / 2 / Math.sqrt(3);
  const [left, right, mid, foot] = [LEFT, LEFT + FIELD, PAD + TALL / 2, PAD + TALL];
  return [
    [left + s, PAD],
    [right - s, PAD],
    [right, mid],
    [right - s, foot],
    [left + s, foot],
    [left, mid],
  ];
}

/** A hexagon on its point, as tall as the field, from `x` and `w` wide. */
function tall(x: number, w: number): Corner[] {
  const s = w / 2 / Math.sqrt(3);
  return [
    [x + w / 2, PAD],
    [x + w, PAD + s],
    [x + w, PAD + TALL - s],
    [x + w / 2, PAD + TALL],
    [x, PAD + TALL - s],
    [x, PAD + s],
  ];
}

/** The lines at 25, 50 and 75, fading out to both ends. */
function lines(c: CanvasRenderingContext2D, x0: number, x1: number, colour: Rgb) {
  for (const v of [25, 50, 75]) {
    const fade = c.createLinearGradient(x0, 0, x1, 0);
    const a = v === 50 ? 0.3 : 0.22;
    for (const [at, k] of [
      [0, 0],
      [0.18, a],
      [0.82, a],
      [1, 0],
    ] as const)
      fade.addColorStop(at, css(colour, k));
    c.fillStyle = fade;
    c.fillRect(x0, levelAt(v / 100) - 0.5, x1 - x0, 1);
  }
}

/** The vectorscope's tint, a square as tall as the field: each place its hue, stronger further out. Kept for a dark ground and a light one. */
const tints = new Map<boolean, HTMLCanvasElement>();
function tint(light: boolean, corners: Rgb[]) {
  let made = tints.get(light);
  if (made) return made;
  made = make(TALL, TALL);
  const c = made.getContext("2d");
  if (!c) return made;
  const out = c.createImageData(TALL, TALL);
  const hue: Rgb = [0, 0, 0];
  for (let y = 0, i = 0; y < TALL; y++) {
    for (let x = 0; x < TALL; x++, i += 4) {
      const cb = (x + 0.5 - TALL / 2) / SPREAD;
      const cr = (TALL / 2 - y - 0.5) / SPREAD;
      hueRound(cb, cr, corners, hue);
      out.data[i] = hue[0];
      out.data[i + 1] = hue[1];
      out.data[i + 2] = hue[2];
      out.data[i + 3] = 255 * (0.07 + 0.42 * Math.hypot(cb, cr));
    }
  }
  c.putImageData(out, 0, 0);
  tints.set(light, made);
  return made;
}

/** The resting field, under the light. */
function field(c: CanvasRenderingContext2D, scope: Scope, p: Palette, corners: Rgb[]) {
  const gain = p.light ? 1.25 : 1;
  c.save();
  if (scope === "vectorscope") {
    const wide = (TALL / 2) * Math.sqrt(3);
    rounded(c, tall(W / 2 - wide / 2, wide), 7);
    c.clip();
    c.drawImage(tint(p.light, corners), W / 2 - TALL / 2, PAD, TALL, TALL);
    c.fillStyle = css(p.dot, 0.1);
    c.fillRect(W / 2 - 0.5, PAD, 1, TALL);
    c.fillRect(0, H / 2 - 0.5, W, 1);
  } else if (scope === "parade") {
    BANDS.forEach((from, k) => {
      const x = LEFT + from;
      const colour = corners[k * 2] as Rgb;
      c.save();
      rounded(c, tall(x, BAND), 6);
      c.fillStyle = css(colour, 0.13 * gain);
      c.fill();
      c.clip();
      lines(c, x - 14, x + BAND + 14, colour);
      c.restore();
    });
  } else {
    const up = c.createLinearGradient(0, PAD, 0, PAD + TALL);
    for (const [at, a] of [
      [0, 0.1],
      [0.5, 0.17],
      [1, 0.1],
    ] as const)
      up.addColorStop(at, css(skyAt(1 - 2 * at, p.light), a * gain));
    rounded(c, long(), 8);
    c.fillStyle = up;
    c.fill();
    c.clip();
    if (scope === "waveform") lines(c, LEFT, LEFT + FIELD, skyAt(0, p.light));
  }
  c.restore();
  if (scope !== "vectorscope") return;
  const { skin } = targets();
  const colour: Rgb = p.light ? [214, 96, 20] : [250, 179, 135];
  const fade = c.createLinearGradient(W / 2, H / 2, skin.x, skin.y);
  fade.addColorStop(0, css(colour, 0.15));
  fade.addColorStop(0.4, css(colour, 0.85));
  fade.addColorStop(1, css(colour, 0.85));
  c.strokeStyle = fade;
  c.lineWidth = 1.25;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(W / 2, H / 2);
  c.lineTo(skin.x, skin.y);
  c.stroke();
}

/** The wave, parade or vectorscope's light, coloured, on a layer of its own. */
function traceLayer(scope: Exclude<Scope, "levels">, src: Px, p: Palette, corners: Rgb[]) {
  const [w, h] = [W * LAYER, H * LAYER];
  const layer = make(w, h);
  const c = layer.getContext("2d");
  if (!c) return layer;
  const { light, colour } = traceOf(scope, src);
  const out = c.createImageData(w, h);
  const data = out.data;
  const hue: Rgb = [0, 0, 0];
  const lone = LONE[scope];
  for (let k = 0; k < light.length; k++) {
    const at = light[k] as Float32Array;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const v = at[i] as number;
        if (v < lone / 20) continue;
        if (scope === "parade") {
          const own = corners[k * 2] as Rgb;
          hue[0] = own[0];
          hue[1] = own[1];
          hue[2] = own[2];
        } else if (scope === "vectorscope") {
          hueRound((x / LAYER - W / 2) / SPREAD, (H / 2 - y / LAYER) / SPREAD, corners, hue);
        } else if (colour) {
          const r = colour[i * 3] as number;
          const g = colour[i * 3 + 1] as number;
          const b = colour[i * 3 + 2] as number;
          ownColour(r, g, b, corners, p.light, hue);
        }
        const white = whiteness(v, p.light);
        const o = i * 4;
        for (let n = 0; n < 3; n++)
          data[o + n] = (hue[n] as number) + ((p.bright[n] as number) - (hue[n] as number)) * white;
        data[o + 3] = 255 * strength(v, lone);
      }
    }
  }
  c.putImageData(out, 0, 0);
  return layer;
}

/** Levels: each channel's shape and line, mirrored about the middle, on a layer drawn at `z`. */
function levelsLayer(src: Px, p: Palette, corners: Rgb[], z: number) {
  const layer = make(Math.round(W * z), Math.round(H * z));
  const c = layer.getContext("2d");
  if (!c) return layer;
  c.scale(z, z);
  c.lineJoin = "round";
  c.lineWidth = 1.25;
  // Where channels cross they add up: to white on a dark ground, to dark on a light one.
  c.globalCompositeOperation = p.light ? "multiply" : "screen";
  const shapes = levelsOf(src);
  const x = (i: number) => LEFT + ((i + 0.5) / 256) * FIELD;
  const y = (v: number, side: number) => H / 2 - side * v * (TALL / 2);
  shapes.forEach((t, k) => {
    c.beginPath();
    c.moveTo(x(0), y(0, 1));
    for (let i = 0; i < 256; i++) c.lineTo(x(i), y(t[i] as number, 1));
    c.lineTo(x(255), y(0, 1));
    for (let i = 255; i >= 0; i--) c.lineTo(x(i), y(t[i] as number, -1));
    c.closePath();
    c.fillStyle = css(corners[k * 2] as Rgb, p.light ? 0.28 : 0.3);
    c.fill();
  });
  shapes.forEach((t, k) => {
    const lit = (v: number) => v > 0.004;
    const [first, last] = [t.findIndex(lit), t.findLastIndex(lit)];
    if (first < 0) return;
    c.strokeStyle = css(corners[k * 2] as Rgb, 0.95);
    for (const side of [1, -1]) {
      c.beginPath();
      for (let i = first; i <= last; i++) c.lineTo(x(i), y(t[i] as number, side));
      c.stroke();
    }
  });
  return layer;
}

/** What's read on top: the vectorscope's targets with their names, or the scale's figures. */
function marks(
  c: CanvasRenderingContext2D,
  scope: Scope,
  p: Palette,
  corners: Rgb[],
  font: string,
) {
  c.textBaseline = "middle";
  if (scope === "waveform" || scope === "parade") {
    c.font = `9.5px ${font}`;
    c.textAlign = "left";
    c.fillStyle = css(p.dot, 0.6);
    for (const v of [100, 75, 50, 25, 0]) c.fillText(String(v), 0, levelAt(v / 100));
  }
  if (scope !== "vectorscope") return;
  const NAMES = ["R", "Yl", "G", "Cy", "B", "Mg"];
  c.font = `500 10px ${font}`;
  c.lineWidth = 1.5;
  for (const t of targets().at) {
    const side = t.name === "Yl" || t.name === "G" ? -1 : 1;
    c.strokeStyle = css(corners[NAMES.indexOf(t.name)] as Rgb);
    c.beginPath();
    c.arc(t.x, t.y, 4, 0, Math.PI * 2);
    c.stroke();
    c.textAlign = side > 0 ? "left" : "right";
    c.fillStyle = css(p.dot, 0.85);
    c.fillText(t.name, t.x + side * 8, t.y + 0.5);
  }
}

/** Draws `scope` of `src` on `canvas`, or only its resting field with no picture. `z` is how many of the canvas's pixels one of W's takes (1 to 4). */
export function paintScope(
  canvas: HTMLCanvasElement,
  scope: Scope,
  src: Px | undefined,
  p: Palette,
  z: number,
): void {
  canvas.width = Math.round(W * z);
  canvas.height = Math.round(H * z);
  const c = canvas.getContext("2d");
  if (!c) return;
  const corners = cornersOf(p.light);
  c.scale(z, z);
  field(c, scope, p, corners);
  if (src) {
    const layer =
      scope === "levels" ? levelsLayer(src, p, corners, z) : traceLayer(scope, src, p, corners);
    c.save();
    // The glow, then the light itself. A filter's pixels are the canvas's own, so it grows with z.
    c.globalAlpha = p.light ? 0.3 : 0.5;
    c.filter = `blur(${GLOW * z}px)`;
    c.drawImage(layer, 0, 0, W, H);
    c.filter = "none";
    c.globalAlpha = 1;
    c.drawImage(layer, 0, 0, W, H);
    c.restore();
  }
  marks(c, scope, p, corners, getComputedStyle(canvas).fontFamily || "system-ui, sans-serif");
}
