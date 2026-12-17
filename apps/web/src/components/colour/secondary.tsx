import type { GradeCurve } from "@mockingbird/wire";
import type { Channel } from "./curves";

/** Hue's x axis: the OkLCh circle, every 30 degrees. */
const HUES = `linear-gradient(90deg, ${Array.from({ length: 13 }, (_, i) => `oklch(0.75 0.15 ${i * 30})`).join(", ")})`;
const GREYS = "linear-gradient(90deg, #000, #fff)";
const CHROMA = "linear-gradient(90deg, oklch(0.7 0 0), oklch(0.7 0.16 30))";

/** The secondary curves: a setting against another, flat until moved; those on hue wrap round. */
export const SECONDARY: Channel[] = [
  { k: "hueHue", name: "Hue/hue", colour: "#c9a0ff", flat: true, wrap: true, strip: HUES },
  { k: "hueSat", name: "Hue/sat", colour: "#ff9f6b", flat: true, wrap: true, strip: HUES },
  { k: "hueLuma", name: "Hue/luma", colour: "#e8e8ee", flat: true, wrap: true, strip: HUES },
  { k: "lumaSat", name: "Luma/sat", colour: "#6aa2ff", flat: true, strip: GREYS },
  { k: "satSat", name: "Sat/sat", colour: "#5be37d", flat: true, strip: CHROMA },
];

/** The secondary curves' keys, which the Curves page's reset puts back too. */
export const SECONDARY_KEYS: GradeCurve[] = SECONDARY.map((c) => c.k);
