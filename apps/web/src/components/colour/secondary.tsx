import type { GradeCurve } from "@mockingbird/wire";
import type { Channel } from "./curves";

/** The secondary curves: a setting against another, flat until moved; those on hue wrap round. */
export const SECONDARY: Channel[] = [
  { k: "hueHue", name: "Hue/hue", flat: true, wrap: true },
  { k: "hueSat", name: "Hue/sat", flat: true, wrap: true },
  { k: "hueLuma", name: "Hue/luma", flat: true, wrap: true },
  { k: "lumaSat", name: "Luma/sat", flat: true },
  { k: "satSat", name: "Sat/sat", flat: true },
];

/** The secondary curves' keys, which the Curves page's reset puts back too. */
export const SECONDARY_KEYS: GradeCurve[] = SECONDARY.map((c) => c.k);
