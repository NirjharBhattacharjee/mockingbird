/**
 * A picture's main colours and how far one palette is from another
 * (docs/COLOUR_RESEARCH.md §8): six colours by weighted k-means in Oklab,
 * and the earth mover's distance between two palettes with CIEDE2000 as the
 * cost, solved exactly.
 */
import { deltaE2000, linearToLab, oklabToLinear } from "./colour.ts";
import { kmeans } from "./stats.ts";

export type Swatch = { L: number; a: number; b: number; share: number };

/** Six main colours of `oklab` (L, a, b triples), largest first. */
export function palette(oklab: ArrayLike<number>, k = 6): Swatch[] {
  const { centres, shares } = kmeans(oklab, 3, k, { seed: 1 });
  return shares
    .map((share, j) => ({
      L: centres[j * 3] as number,
      a: centres[j * 3 + 1] as number,
      b: centres[j * 3 + 2] as number,
      share,
    }))
    .sort((x, y) => y.share - x.share);
}

const lab = (s: Swatch) => linearToLab(oklabToLinear([s.L, s.a, s.b]));

/** ΔE2000 between two swatches. */
export const swatchDelta = (x: Swatch, y: Swatch) => deltaE2000(lab(x), lab(y));

/**
 * The cheapest way to move `supply` onto `demand` (each adding to the same
 * total) when a unit from i to j costs `cost[i][j]`: successive shortest
 * paths with Bellman-Ford on the residual graph, exact for these sizes.
 * ponytail: O((m + n)² · m · n) an augmentation; fine for 6×6, use a
 * network simplex past about 50 colours.
 */
export function transport(supply: number[], demand: number[], cost: number[][]): number {
  const [m, n] = [supply.length, demand.length];
  const flow = supply.map(() => demand.map(() => 0));
  const [left, need] = [[...supply], [...demand]];
  const EPS = 1e-12;
  const at = (i: number, j: number) => (flow[i] as number[])[j] as number;
  const add = (i: number, j: number, v: number) => {
    (flow[i] as number[])[j] = at(i, j) + v;
  };
  for (let guard = 0; guard < 4 * (m + n) * (m + n); guard++) {
    // Nodes: sources 0..m-1, sinks m..m+n-1. Start from every source with supply left.
    const dist = new Array(m + n).fill(Number.POSITIVE_INFINITY);
    const from = new Array(m + n).fill(-1);
    for (let i = 0; i < m; i++) if ((left[i] as number) > EPS) dist[i] = 0;
    for (let pass = 0; pass < m + n; pass++) {
      let changed = false;
      for (let i = 0; i < m; i++)
        for (let j = 0; j < n; j++) {
          const c = (cost[i] as number[])[j] as number;
          if (dist[i] + c < dist[m + j] - EPS) {
            dist[m + j] = dist[i] + c;
            from[m + j] = i;
            changed = true;
          }
          if (at(i, j) > EPS && dist[m + j] - c < dist[i] - EPS) {
            dist[i] = dist[m + j] - c;
            from[i] = m + j;
            changed = true;
          }
        }
      if (!changed) break;
    }
    let sink = -1;
    for (let j = 0; j < n; j++)
      if ((need[j] as number) > EPS && (sink < 0 || dist[m + j] < dist[m + sink])) sink = j;
    if (sink < 0 || !Number.isFinite(dist[m + sink])) break;
    // The path alternates source, sink, source, ... sink: it adds flow on
    // each source-to-sink step and takes it back on each sink-to-source one.
    const path = [m + sink];
    for (let v = m + sink; from[v] >= 0 && path.length <= m + n; v = from[v]) path.unshift(from[v]);
    let amount = Math.min(need[sink] as number, left[path[0] as number] as number);
    for (let k = 1; k < path.length - 1; k += 2)
      amount = Math.min(amount, at(path[k + 1] as number, (path[k] as number) - m));
    for (let k = 0; k < path.length; k += 2) {
      const j = (path[k + 1] as number) - m;
      add(path[k] as number, j, amount);
      if (k + 2 < path.length) add(path[k + 2] as number, j, -amount);
    }
    left[path[0] as number] = (left[path[0] as number] as number) - amount;
    need[sink] = (need[sink] as number) - amount;
    if (need.every((v) => v <= EPS)) break;
  }
  let total = 0;
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) total += at(i, j) * ((cost[i] as number[])[j] as number);
  return total;
}

/**
 * The clip's palette against the reference's: the earth mover's distance
 * in ΔE2000, and the reference's colours whose nearest clip colour is over
 * ΔE2000 10 away, by index.
 */
export function comparePalettes(
  clip: Swatch[],
  reference: Swatch[],
): { emd: number; unmatched: number[] } {
  if (!clip.length || !reference.length) return { emd: 0, unmatched: [] };
  const cost = clip.map((c) => reference.map((r) => swatchDelta(c, r)));
  const unmatched = reference
    .map((_, j) => j)
    .filter((j) => Math.min(...cost.map((row) => row[j] as number)) > 10);
  const emd = transport(
    clip.map((s) => s.share),
    reference.map((s) => s.share),
    cost,
  );
  return { emd, unmatched };
}
