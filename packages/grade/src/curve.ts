/** A grade's curves (`curve`, `curveR/G/B`, the hue curves) as functions. */

/** A curve's points, as `curveError` allows them, as a smooth function on 0-1 that never overshoots (Fritsch-Butland). */
export function curveOf(text: string): ((x: number) => number) | undefined {
  const pts = text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.split("/").map(Number) as [number, number]);
  if (!pts.length) return;
  if (pts.length === 1) return () => (pts[0] as [number, number])[1];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const last = pts.length - 1;
  const d = xs
    .slice(1)
    .map((x, i) => ((ys[i + 1] as number) - (ys[i] as number)) / (x - (xs[i] as number)));
  const m = xs.map((_, i) => {
    if (i === 0) return d[0] as number;
    if (i === last) return d[last - 1] as number;
    const [a, b] = [d[i - 1] as number, d[i] as number];
    return a * b <= 0 ? 0 : 2 / (1 / a + 1 / b);
  });
  return (x) => {
    if (x <= (xs[0] as number)) return ys[0] as number;
    if (x >= (xs[last] as number)) return ys[last] as number;
    let i = 0;
    while (x > (xs[i + 1] as number)) i++;
    const [x0, x1, y0, y1] = [xs[i], xs[i + 1], ys[i], ys[i + 1]] as number[] as [
      number,
      number,
      number,
      number,
    ];
    const h = x1 - x0;
    const s = (x - x0) / h;
    const [h00, h10, h01, h11] = [
      2 * s ** 3 - 3 * s ** 2 + 1,
      s ** 3 - 2 * s ** 2 + s,
      -2 * s ** 3 + 3 * s ** 2,
      s ** 3 - s ** 2,
    ];
    return h00 * y0 + h10 * h * (m[i] as number) + h01 * y1 + h11 * h * (m[i + 1] as number);
  };
}
