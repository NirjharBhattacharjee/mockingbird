import {
  CELL,
  CELLS,
  CENTRES,
  COLS,
  colourAt,
  GAPS,
  HEIGHT,
  type Hive,
  mix,
  type Rgb,
  WIDTH,
} from "./hive";

/** Draws the honeycomb (`hive.ts`) on a canvas, in the theme's colours. */

/** The theme's colours it's drawn in: what's behind it, its trail, its brightest pixel and its dot. */
export type Palette = {
  ground: Rgb;
  trail: Rgb;
  bright: Rgb;
  dot: Rgb;
  /** The puck's cross and its edge: light on dark, and the other way round on a light ground. */
  line: Rgb;
  edge: Rgb;
  light: boolean;
};

/** Reads them where `el` is, any CSS colour as red, green and blue. */
export function paletteAt(el: Element): Palette {
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext(
    "2d",
    { willReadFrequently: true },
  );
  const rgb = (colour: string): Rgb => {
    if (!c) return [0, 0, 0];
    c.fillStyle = colour;
    c.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = c.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  };
  const css = getComputedStyle(el);
  const token = (name: string) => css.getPropertyValue(name).trim();
  // The dock and the side panel have a ground each: the nearest that's painted.
  let ground = token("--background");
  for (let up: Element | null = el; up; up = up.parentElement) {
    const { backgroundColor } = getComputedStyle(up);
    if (/^(transparent|rgba\(0, 0, 0, 0\))$/.test(backgroundColor)) continue;
    ground = backgroundColor;
    break;
  }
  const g = rgb(ground);
  const light = g[0] + g[1] + g[2] > 384;
  // Computed, not the token: a canvas can't read light-dark(), which the dock's is.
  const ink = rgb(css.color);
  const [white, black] = [rgb(token("--on-viewer")), rgb(token("--viewer"))];
  return {
    ground: g,
    // Classic has no sky.
    trail: rgb(token("--ctp-sky") || token("--chart-1")),
    bright: light ? ink : white,
    dot: ink,
    line: light ? black : white,
    edge: light ? white : black,
    light,
  };
}

export const css = ([r, g, b]: Rgb, a = 1) => `rgb(${r | 0} ${g | 0} ${b | 0} / ${a})`;

/** The colour a trail has where nothing else is drawn, in three steps. */
export function trailColour(p: Palette, heat: number): Rgb {
  if (heat > 0.85) return mix(p.trail, p.bright, 0.6);
  return mix(p.ground, p.trail, heat > 0.6 ? 0.9 : heat > 0.35 ? 0.45 : 0.22);
}

/**
 * A canvas of square pixels and their glow, which every painter draws with. Sizes are the page's
 * pixels at full size. `half` says a pixel's middle is half a cell into the grid, not on its lines.
 */
export function pixelLayer(canvas: HTMLCanvasElement, half: boolean) {
  const layer = document.createElement("canvas");
  // Small and blurred, it's the glow.
  const small = document.createElement("canvas");
  const c = canvas.getContext("2d");
  const f = layer.getContext("2d");
  const g = small.getContext("2d");

  /** Starts a picture, `cell` being how many of the screen's pixels one of its own takes. */
  return (width: number, height: number, cell: number) => {
    if (!c || !f || !g) return;
    const [w, h] = [(width / CELL) * cell, (height / CELL) * cell];
    if (canvas.width !== w || canvas.height !== h || layer.width !== w || layer.height !== h) {
      canvas.width = layer.width = w;
      canvas.height = layer.height = h;
    }
    if (small.width !== width / 2 || small.height !== height / 2) {
      small.width = width / 2;
      small.height = height / 2;
    }
    const q = cell / CELL;
    const gap = Math.round(cell / 4);
    const size = (cell - gap) / q;
    // With an odd number left over a pixel's edges would fall between two of the screen's.
    const off = ((half ? gap : cell - gap) % 2) / 2;
    f.setTransform(q, 0, 0, q, off, off);
    f.clearRect(-CELL, -CELL, width + 2 * CELL, height + 2 * CELL);
    return {
      f,
      q,
      off,
      square(colour: Rgb, x: number, y: number, z = size) {
        f.fillStyle = css(colour);
        f.fillRect(x - z / 2, y - z / 2, z, z);
      },
      /** Puts it on the canvas, over its glow. */
      show(glow: number) {
        g.clearRect(0, 0, small.width, small.height);
        g.filter = "blur(4px)";
        g.drawImage(layer, 0, 0, small.width, small.height);
        c.clearRect(0, 0, w, h);
        c.globalAlpha = glow;
        c.drawImage(small, 0, 0, w, h);
        c.globalAlpha = 1;
        c.drawImage(layer, 0, 0);
      },
    };
  };
}

/** A painter for `canvas`. `cell` is how many of the screen's pixels one of the honeycomb's takes, `ratio` how many one of the page's does. */
export function painter(canvas: HTMLCanvasElement) {
  const start = pixelLayer(canvas, true);
  let hues: Rgb[] = [];
  let huesFor: Palette | undefined;

  return (hive: Hive, p: Palette, cell: number, ratio: number) => {
    const picture = start(WIDTH, HEIGHT, cell);
    if (!picture) return;
    const { f, q, square } = picture;
    if (huesFor !== p) {
      hues = CELLS.map(({ k, u, v }) => colourAt(k, u, v, p.light));
      huesFor = p;
    }

    // The trail where no hexagon is.
    for (const i of GAPS) {
      const heat = hive.heat[i] as number;
      if (!heat) continue;
      const colour = trailColour(p, heat);
      square(colour, ((i % COLS) + 0.5) * CELL, (Math.floor(i / COLS) + 0.5) * CELL);
    }
    const { x, y, a, w: white } = hive.out;
    for (let j = 0; j < CELLS.length; j++) {
      const [hue, strong, lit] = [hues[j] as Rgb, a[j] as number, white[j] as number];
      // On a light ground a pixel lights up in its own colour: to white it would go out, and to
      // dark it would go muddy.
      const colour = p.light
        ? mix(p.ground, hue, Math.min(1, strong + lit))
        : mix(mix(p.ground, hue, strong), p.bright, lit);
      square(colour, x[j] as number, y[j] as number);
    }

    // The puck: a cross one of the page's pixels thick where it's set, a dot where it isn't.
    const px = ratio / q;
    const whole = (n: number) => Math.round(n * q) / q;
    for (let k = 0; k < CENTRES.length; k++) {
      const [u, v] = hive.pucks[k] as [number, number];
      const [cx, cy] = hive.place(k).map(whole) as [number, number];
      if (!u && !v && hive.held() !== k) {
        square(mix(p.ground, p.dot, 0.7), cx, cy, 2 * px);
        continue;
      }
      for (const [colour, thick, long] of [
        [css(p.edge, 0.7), 2.4, 4.7],
        [css(p.line), 1, 4],
      ] as const) {
        f.fillStyle = colour;
        f.fillRect(cx - long * px, cy - (thick / 2) * px, long * 2 * px, thick * px);
        f.fillRect(cx - (thick / 2) * px, cy - long * px, thick * px, long * 2 * px);
      }
    }

    picture.show(p.light ? 0.45 : 0.55);
  };
}
