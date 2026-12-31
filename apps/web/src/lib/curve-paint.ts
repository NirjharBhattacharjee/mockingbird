import { type Field, fieldColour, HEIGHT, PAD, widthOf } from "./curve-field";
import type { Point } from "./grade";
import { CELL, mix, type Rgb } from "./hive";
import { css, type Palette, pixelLayer, trailColour } from "./hive-paint";

/** Draws a field of curves (`curve-field.ts`) on a canvas, in the theme's colours. */

/**
 * A painter for `canvas`, with `cell` and `ratio` as the honeycomb's has. `points` are the picked
 * curve's, as places on the canvas, and `picked` is the selected one, or -1.
 */
export function fieldPainter(canvas: HTMLCanvasElement) {
  const start = pixelLayer(canvas, false);
  let hues: Rgb[] = [];
  /** The grid's pixels that aren't the field's: round it, where only a trail shows. */
  let round: { i: number; x: number; y: number }[] = [];
  let huesFor: { field: Field; p: Palette; k: string } | undefined;

  const outside = ({ cells, heat, gridCols }: Field) => {
    const first = cells[0];
    if (!first) return [];
    // Where the grid starts, from any one pixel of the field.
    const left = first.x - (first.i % gridCols) * CELL;
    const top = first.y - Math.floor(first.i / gridCols) * CELL;
    const taken = new Set(cells.map((c) => c.i));
    return Array.from(heat, (_, i) => ({
      i,
      x: left + (i % gridCols) * CELL,
      y: top + Math.floor(i / gridCols) * CELL,
    })).filter((c) => !taken.has(c.i));
  };

  return (
    field: Field,
    p: Palette,
    cell: number,
    ratio: number,
    points: Point[],
    picked: number,
  ) => {
    const shown = field.shown();
    const picture = start(widthOf(field.cols) + 2 * PAD, HEIGHT + 2 * PAD, cell);
    if (!shown || !picture) return;
    const { f, q, off, square } = picture;
    const { k, others } = shown;
    if (huesFor?.field !== field || huesFor.p !== p || huesFor.k !== k) {
      if (huesFor?.field !== field) round = outside(field);
      hues = field.cells.map((c) => fieldColour(k, c.across, c.up, p.light));
      huesFor = { field, p, k };
    }

    for (const { i, x, y } of round) {
      const heat = field.heat[i] as number;
      if (heat) square(trailColour(p, heat), x, y);
    }
    const { x, y, a, w: white, other } = field.out;
    for (let j = 0; j < field.cells.length; j++) {
      const strong = a[j] as number;
      if (!strong) continue;
      const lit = white[j] as number;
      const theirs = others[(other[j] as number) - 1];
      let hue = hues[j] as Rgb;
      if (theirs) {
        const { across, up } = field.cells[j] as Field["cells"][number];
        hue = fieldColour(theirs.k, across, up, p.light);
      }
      // On a light ground a pixel lights up in its own colour, never to white.
      const colour = p.light
        ? mix(p.ground, hue, Math.min(1, strong + lit * 0.4))
        : mix(mix(p.ground, hue, strong), p.bright, lit);
      square(colour, x[j] as number, y[j] as number);
    }

    // The points, on the screen's own pixels: squares with a gap of ground round them.
    f.setTransform(1, 0, 0, 1, 0, 0);
    const px = (n: number) => Math.max(1, Math.round(n * ratio));
    for (let i = 0; i < points.length; i++) {
      const at = points[i] as Point;
      const side = px(7);
      const [left, top] = at.map((n) => Math.round(n * q + off - side / 2)) as Point;
      const [cx, cy] = [left + side / 2, top + side / 2];
      const block = (dx: number, dy: number, wide: number, high: number) =>
        f.fillRect(Math.round(cx + dx), Math.round(cy + dy), wide, high);
      f.fillStyle = css(p.ground);
      const edge = side + 2 * px(2);
      block(-edge / 2, -edge / 2, edge, edge);
      f.fillStyle = css(i === picked ? p.bright : mix(p.ground, p.bright, 0.78));
      block(-side / 2, -side / 2, side, side);
      if (i !== picked) continue;
      // Its ticks are as far from it on every side.
      const [thin, long, gap] = [px(1), px(4), px(1.5)];
      block(-thin / 2, -side / 2 - gap - long, thin, long);
      block(-thin / 2, side / 2 + gap, thin, long);
      block(-side / 2 - gap - long, -thin / 2, long, thin);
      block(side / 2 + gap, -thin / 2, long, thin);
    }

    picture.show(p.light ? 0.4 : 0.55);
  };
}
