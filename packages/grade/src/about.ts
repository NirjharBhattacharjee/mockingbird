/**
 * What each grade setting does, in a line: the effects catalog lists it and the
 * page can show it. docs/COLOUR.md §1 has the ranges and what a strong setting
 * measures. Keyed by every setting of `Grade`; a test fails on a setting without
 * a line.
 */
import type { Grade } from "./index.ts";

const trio = (k: string, what: string) => ({
  [`${k}R`]: `${what}, red`,
  [`${k}G`]: `${what}, green`,
  [`${k}B`]: `${what}, blue`,
});
const wheel = (k: string, what: string) => ({
  ...trio(k, what),
  [`${k}M`]: `${what}, all channels`,
});

export const GRADE_ABOUT = {
  input: "the camera's log curve and gamut; rec709 does nothing",
  exposure: "stops in linear light; +1 doubles it",
  temperature: "warmer above 0, cooler below; luma kept",
  tint: "magenta above 0, green below; luma kept",
  rolloff:
    "how much exposure, temperature and tint fade toward white, as a camera's own curve does: 0 not at all, 1 as most cameras'. With it, temperature and tint leave burnt white white; a lower exposure still greys it, by less. Not for a log input",
  ...trio("cdlSlope", "ASC CDL slope: out = in × slope"),
  ...trio("cdlOffset", "ASC CDL offset: added after the slope"),
  ...trio("cdlPower", "ASC CDL power: the result to this power"),
  cdlSat: "ASC CDL saturation about Rec.709 luma, after slope, offset and power",
  ...wheel("lift", "raises the blacks, leaving white: v + lift × (1 − v)"),
  ...wheel("gamma", "above 1 lifts the mids: v^(1/gamma)"),
  ...wheel("gain", "scales: v × gain"),
  ...wheel("offset", "adds: v + offset"),
  contrast: "about pivot; 1 leaves it",
  pivot: "the level contrast turns about",
  highlights: "brightens (above 0) or recovers (below) the bright tones, ends kept",
  shadows: "opens (above 0) or deepens (below) the dark tones, ends kept",
  whites: "moves the white end of the tone curve with a soft knee",
  blacks: "moves the black end of the tone curve with a soft knee",
  curve: 'master curve, up to 16 points "x/y" from 0 to 1, x rising',
  curveR: "red curve, after the master",
  curveG: "green curve, after the master",
  curveB: "blue curve, after the master",
  shadowA: "shadow colour wheel: Oklab a (green below 0, red-magenta above)",
  shadowB: "shadow colour wheel: Oklab b (blue below 0, yellow above)",
  midA: "midtone colour wheel: Oklab a",
  midB: "midtone colour wheel: Oklab b",
  highA: "highlight colour wheel: Oklab a",
  highB: "highlight colour wheel: Oklab b",
  zoneBalance: "where the colour wheels' zones cross: above 0 more of the picture is highlights",
  hueHue:
    "hue against hue shift, in OkLCh: x is the hue (0-1 of the circle), y 0.5 none, ±0.5 is ±60°",
  hueSat: "hue against saturation: y × 2 is the factor, 0.5 leaves it",
  hueLuma: "hue against lightness: (y − 0.5) × 0.4 Oklab L, weighted by chroma",
  lumaSat: "lightness against saturation: y × 2 is the factor",
  satSat: "saturation against saturation: x is chroma over 0.32, y × 2 the factor",
  density:
    "colour made as film makes it, by dyes: vivid colours go deeper and darker, leaves quieter, no hue turned, greys hold, and the master `curve` keeps every hue as it was; 1 is a film print",
  vibrance: "saturation that favours dull colours and spares skin",
  saturation: "0 is black and white",
  warp: 'colours to move, up to 8 "from>to" in hex, read off the graded picture: "c48a7e>c58f72" turns that skin into this and what is near it part of the way; greys never move',
  lut: "a .cube from the user's library by name (imported, or a match's), or none",
  lutMix: "how much of the library LUT",
  look: "one of the free looks, or none",
  fitted:
    "not a setting: the mark color_grade leaves on a grade it fitted, to know its own work from a person's",
  lookMix: "how much of the look",
  grain: "film grain, strongest in the mids",
  grainSize: "grain size in pixels at 1080p",
  grainColor: "how much the grain varies in colour, not only brightness",
  halation: "red-orange glow bleeding round bright edges",
  halationRadius: "halation's spread, of the picture's width",
  halationThreshold: "the level above which highlights halate",
  halationHue: "halation's hue in degrees: 0 red, 60 yellow",
  bloom: "soft glow round the highlights",
  bloomRadius: "bloom's spread, of the picture's width",
  bloomThreshold: "the level above which highlights bloom",
  vignette: "darkens (below 0) or lightens (above) the edges",
  vignetteSize: "where the vignette starts, from the middle (0) to the corners (1)",
  vignetteFeather: "how soft the vignette's edge is",
  vignetteRoundness: "0 follows the frame's shape, 1 a circle, −1 squarer",
  vignetteX: "the vignette's middle, across the picture: 0 left, 1 right",
  vignetteY: "the vignette's middle, down the picture: 0 top, 1 bottom",
  diffusion: "softens the picture like a diffusion filter, most in the highlights",
  diffusionRadius: "diffusion's spread, of the picture's width",
  sharpen: "unsharp mask, after everything else",
} as Record<keyof Grade, string>;
