/** For dock-depth.integration.test.ts: what the dock's look has to leave as it is. */

const COLOUR = "#review-panel [data-colour]";
/** Things outside the dock, by where they are, most of them drawn by what draws the dock's own. */
export const OUTSIDE = {
  wide: {
    "the open thread": "#sidebar :has(> [aria-current=page])",
    "New thread": "#sidebar [data-new-thread]",
    "the message box": "form:has(#message)",
    "the side panel's open tab": '#side-tabs [aria-selected="true"]',
    "the side panel's other tabs": '#side-tabs [aria-selected="false"]',
  },
  timeline: {
    "a clip on the timeline": '#review-panel [data-row="Clips"] [data-bar]',
    "a track there": '#review-panel [data-row="Clips"]',
    "a track's name there": '#review-panel :has(> [data-row="Clips"]) > :first-child',
  },
  Basic: {
    "its tabs": `${COLOUR} [role="tablist"]`,
    "a tool's name": `${COLOUR} section[aria-label="Light"] h4`,
    "a tool panel": `${COLOUR} section[aria-label="Scope"]`,
    "a slider that's set": `${COLOUR} [role="slider"][aria-label="Exposure"]`,
    "its number": `${COLOUR} [aria-label="Exposure, as a number"]`,
    "a slider at rest": `${COLOUR} [role="slider"][aria-label="Contrast"]`,
    "its number at rest": `${COLOUR} [aria-label="Contrast, as a number"]`,
    "a coloured track": `${COLOUR} [role="slider"][aria-label="Temp"]`,
    "the look picked": `${COLOUR} [aria-label="Look"] [aria-pressed="true"]`,
    "a look": `${COLOUR} [aria-label="Look"] [aria-pressed="false"]`,
    "a list": `${COLOUR} [aria-label="Shot in"]`,
    "the scope picked": `${COLOUR} [aria-label="Which scope"] [aria-pressed="true"]`,
    "the clip picked": `${COLOUR} [aria-label="Clips"] [aria-current="true"]`,
    "Save grade": `${COLOUR} button[title^="Save grade"]`,
  },
  Hex: { "a hexagon's name": `${COLOUR} [data-wheel="gain"] ~ span` },
  numbers: { "a number in a table": `${COLOUR} [aria-label="Gain red"]` },
  Curves: { "a curve": `${COLOUR} section[aria-label="Light"] [role="application"]` },
  Finish: { "the effect picked": `${COLOUR} div:has(> [aria-label="Grain settings"])` },
  Match: {
    "a reference": `${COLOUR} [aria-label^="Reference "]`,
    Add: `${COLOUR} label[title^="Add"]`,
  },
};

/** What the dock lays out in a way of its own, so where it is has to stay put too: a box, and what's in it. */
export const PLACES: Record<string, Record<string, [box: string, inside: string]>> = {
  Hex: {
    "the hexagons' canvas": [`${COLOUR} [role="group"][aria-label="Colour"]`, "canvas"],
    "a hexagon": [`${COLOUR} [role="group"][aria-label="Colour"]`, '[data-wheel="gain"]'],
  },
  numbers: {
    "a table": [`${COLOUR} section[aria-label="Primaries"]`, '[aria-label="Gain red"]'],
  },
};

/**
 * How each of those is drawn, by day in Latte and at night in Classic (`drawn` in dock-eyes.ts):
 * read off the page as it was before the dock had a look of its own. A change meant for the whole
 * page changes these; one meant for the dock doesn't.
 */
export const DRAWN: Record<"latte" | "classic", Record<string, string>> = {
  latte: {
    "a clip on the timeline":
      "#4c4f69 400 | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat",
    "a track there":
      "#4c4f69 400 | #dce0e8, 6px, flat | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat | #c9d8f5, 3px, flat edge #6797f5 | clear picture, 0px, flat | #b9cdf5, 0px, flat",
    "a track's name there": "#5c5f77 400 | #eff1f5, 0px, flat",
    "the open thread": "#4c4f69 400 | #dce0e8, 8px, flat",
    "New thread": "#eff1f5 500 in 8px 16px | #8839ef, 8px, #000000/0.05 0px 1px 2px 0px",
    "the message box":
      "#4c4f69 400 | #e6e9ef, 16px, #000000/0.10 0px 1px 3px 0px, #000000/0.10 0px 1px 2px -1px edge #ccd0da | #dce0e8, 8px, flat",
    "the side panel's open tab": "#4c4f69 400 in 0px 12px | #dce0e8, 8px, flat",
    "the side panel's other tabs": "#5c5f77 400 in 0px 12px",
    "its tabs":
      "#4c4f69 400 in 2px | #dce0e8, 8px, flat | #eff1f5, 6px, #000000/0.10 0px 1px 3px 0px, #000000/0.10 0px 1px 2px -1px | #8839ef, round, flat, 6x6",
    "a tool's name": "#4c4f69 600",
    "a tool panel": "#4c4f69 400",
    "a slider that's set":
      "#4c4f69 400 | #ccd0da, round, flat | #8839ef, round, flat, 2x4 | #eff1f5, round, flat, 16x16 | #8040de, round, flat, 12x12",
    "its number": "#8040de 400 in 0px 5px",
    "a slider at rest":
      "#4c4f69 400 | #ccd0da, round, flat | #8839ef, round, flat, 0x4 | #eff1f5, round, flat, 16x16 | #4c4f69/0.90, round, flat, 12x12",
    "its number at rest": "#4c4f69/0.90 400 in 0px 5px",
    "a coloured track":
      "#4c4f69 400 | clear picture, round, flat | #eff1f5, round, flat, 16x16 | #4c4f69/0.90, round, flat, 12x12",
    "the look picked": "#4c4f69 400 | #0b0b10, 5px, #8839ef 0px 0px 0px 2px",
    "a look": "#4c4f69 400 | #dce0e8, 5px, flat",
    "a list": "#4c4f69/0.90 400 in 0px 20px 0px 6px",
    "the scope picked": "#8040de 500",
    "the clip picked":
      "#4c4f69 400 | #0b0b10, 8px, #8839ef 0px 0px 0px 2px | #0b0b10, round, #8839ef 0px 0px 0px 2px, 8x8",
    "Save grade": "#eff1f5 500 in 0px 12px | #8839ef, 8px, #000000/0.05 0px 1px 2px 0px",
    "a hexagon's name": "#5c5f77 500",
    "a curve": "#4c4f69 400",
    "the effect picked":
      "#4c4f69 400 in 0px 8px | #dce0e8, 8px, flat | #bcc0cc, round, flat | #8839ef, round, flat | #eff1f5, round, flat, 16x16 | #4c4f69/0.90, round, flat, 12x12",
    "a reference": "#4c4f69 400 | #0b0b10, 8px, #ccd0da 0px 0px 0px 1px",
    Add: "#5c5f77 400 | clear, 8px, flat edge #ccd0da",
    "a number in a table": "#4c4f69/0.90 400 in 0px 5px",
  },
  classic: {
    "a clip on the timeline":
      "#edeef1 400 | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat",
    "a track there":
      "#edeef1 400 | #0a0b0e, 6px, flat | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat | #1f2b3a, 3px, flat edge #4d72a1 | clear picture, 0px, flat | #27374b, 0px, flat",
    "a track's name there": "#9a9fa6 400 | #0e0f12, 0px, flat",
    "the open thread": "#edeef1 400 | #26292e, 8px, flat",
    "New thread": "#0d1014 500 in 8px 16px | #6fa7ee, 8px, #000000/0.05 0px 1px 2px 0px",
    "the message box":
      "#edeef1 400 | #16181c, 16px, #000000/0.10 0px 1px 3px 0px, #000000/0.10 0px 1px 2px -1px edge #2b2e32 | #1d1f23, 8px, flat",
    "the side panel's open tab": "#edeef1 400 in 0px 12px | #1d1f23, 8px, flat",
    "the side panel's other tabs": "#9a9fa6 400 in 0px 12px",
    "its tabs":
      "#edeef1 400 in 2px | #1d1f23, 8px, flat | #0e0f12, 6px, #000000/0.10 0px 1px 3px 0px, #000000/0.10 0px 1px 2px -1px | #6fa7ee, round, flat, 6x6",
    "a tool's name": "#edeef1 600",
    "a tool panel": "#edeef1 400",
    "a slider that's set":
      "#edeef1 400 | #2b2e32, round, flat | #6fa7ee, round, flat, 2x4 | #0e0f12, round, flat, 16x16 | #edeef1, round, flat, 12x12",
    "its number": "#edeef1 400 in 0px 5px",
    "a slider at rest":
      "#edeef1 400 | #2b2e32, round, flat | #6fa7ee, round, flat, 0x4 | #0e0f12, round, flat, 16x16 | #eceef1/0.70, round, flat, 12x12",
    "its number at rest": "#eceef1/0.70 400 in 0px 5px",
    "a coloured track":
      "#edeef1 400 | clear picture, round, flat | #0e0f12, round, flat, 16x16 | #eceef1/0.70, round, flat, 12x12",
    "the look picked": "#edeef1 400 | #0b0b10, 5px, #6fa7ee 0px 0px 0px 2px",
    "a look": "#edeef1 400 | #1d1f23, 5px, flat",
    "a list": "#eceef1/0.70 400 in 0px 20px 0px 6px",
    "the scope picked": "#edeef1 500",
    "the clip picked":
      "#edeef1 400 | #0b0b10, 8px, #6fa7ee 0px 0px 0px 2px | #0b0b10, round, #6fa7ee 0px 0px 0px 2px, 8x8",
    "Save grade": "#0d1014 500 in 0px 12px | #6fa7ee, 8px, #000000/0.05 0px 1px 2px 0px",
    "a hexagon's name": "#9a9fa6 500",
    "a curve": "#edeef1 400",
    "the effect picked":
      "#edeef1 400 in 0px 8px | #1d1f23, 8px, flat | #35383d, round, flat | #6fa7ee, round, flat | #0e0f12, round, flat, 16x16 | #eceef1/0.70, round, flat, 12x12",
    "a reference": "#edeef1 400 | #0b0b10, 8px, #2b2e32 0px 0px 0px 1px",
    Add: "#9a9fa6 400 | clear, 8px, flat edge #2b2e32",
    "a number in a table": "#eceef1/0.70 400 in 0px 5px",
  },
};

/** Where each of `PLACES` is, read off the page before the dock had a look of its own, like `DRAWN`. */
export const PLACED: Record<string, string> = {
  "the hexagons' canvas": "580x240: 76,9 428x234 in 580px",
  "a hexagon": "580x240: 290,26 99x114 in 580px",
  "a table": "282x176: 94,112 65x32 in 90px 60px 60px 60px",
};
