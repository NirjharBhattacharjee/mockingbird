/** How a ducked sound is turned down under the speech: ffmpeg's sidechaincompress settings. */
export type Duck = { threshold: number; ratio: number; attack: number; release: number };

/** auto-editor's defaults: down 85% while the speech is above 4%, in 100 ms, back in 500 ms. */
export const DUCK: Duck = { threshold: 0.04, ratio: 8, attack: 100, release: 500 };

/** `heard`, in dB, raises the speech for the duck's ear alone, not in the mix. */
export const duckFilter = ({ threshold, ratio, attack, release }: Duck = DUCK, heard = 0) =>
  `sidechaincompress=threshold=${threshold}:ratio=${ratio}:attack=${attack}:release=${release}${heard ? `:level_sc=${(10 ** (heard / 20)).toFixed(4)}` : ""}`;

/** The settings a render ducked with, for its result; empty if nothing ducked. */
export const duckNote = (d: Duck | undefined) =>
  d
    ? `; ducked under the speech at threshold ${d.threshold}, ratio ${d.ratio}, attack ${d.attack} ms, release ${d.release} ms`
    : "";
