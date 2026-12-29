// The input schemas of the colour tools, kept out of tools.ts for its size.
import { MATCH_MODES, MATCH_RANGES } from "@mockingbird/grade";
import { FILM_LIGHTS, FILM_MOODS } from "@mockingbird/grade/film";

const path = { type: "string", description: "Absolute path to the file" };
const from = { type: "number", description: "Start, in seconds of the file" };
const to = { type: "number", description: "End, in seconds of the file" };
const source = (what: string) => ({
  type: "object",
  description: what,
  properties: { path, from, to },
  required: ["path"],
});
const range = (k: keyof typeof MATCH_RANGES, what: string) => ({
  type: "number",
  minimum: MATCH_RANGES[k].min,
  maximum: MATCH_RANGES[k].max,
  description: `${MATCH_RANGES[k].min} to ${MATCH_RANGES[k].max} (default ${MATCH_RANGES[k].default}): ${what}`,
});

const stops = (maximum: number) => ({ type: "number", minimum: 0, maximum });
/** What a call says of its `clips`, and each of `places` of its own. */
const cast = {
  type: "object",
  properties: { orange: stops(3), blue: stops(3), green: stops(1.5), magenta: stops(1.5) },
};
const exposure = { type: "number", minimum: -5, maximum: 5 };

export const INPUT = {
  color_grade: {
    type: "object",
    properties: {
      project: {
        type: "string",
        description: "A project file: its clips are graded and saved. Or give `clip`",
      },
      clips: {
        type: "array",
        items: { type: "string" },
        description:
          "Only these clips and inserts, by id, whatever grade they have (default: all the footage that has no look of its own)",
      },
      film: {
        type: "string",
        enum: [...FILM_MOODS, "all", "off"],
        description:
          "Default: the film a clip was graded for before, or `natural`. `natural`: real light, soft highlights, deep but open shadows. `warm`: golden skin, teal shade. `moody`: low key, thin cold colour. `crisp`: bright, clean and neutral, deep black. `all`: a sheet of the four on each scene, nothing saved. `off`: only the camera's faults, white balance and a dark exposure",
      },
      light: {
        type: "string",
        enum: [...FILM_LIGHTS],
        description:
          "What the light's colour is, which only somebody who sees the picture can say. Default: what was last said of the clip, here or with `white`, or `auto`. `auto`: takes out a little, a fifth of it at most. `white`: the camera was set wrong, so most of it goes. `keep`: a lamp, a sunset, a neon sign, so none does",
      },
      white: {
        type: "object",
        description:
          "Better than `light` when there's something white or grey in the picture (paper, a shirt, a road): where it is. The light is read off it and all of it taken out, for the clips in `clips`",
        properties: {
          x: { type: "number", description: "0 to 1 across the clip's picture in the sheet" },
          y: { type: "number", description: "0 to 1 down it" },
          clip: { type: "string", description: "The clip it's in (default the first of `clips`)" },
          at: { type: "number", description: "Seconds of its source (default the sheet's moment)" },
        },
        required: ["x", "y"],
      },
      strength: {
        type: "number",
        minimum: 0,
        maximum: 1,
        description:
          "0 to 1 (default: what the clip was graded at before, or 1): how much of the grade",
      },
      cast: {
        ...cast,
        description:
          "For `clips`: what the camera put in that shouldn't be there, in stops, such as {blue: 0.7}. Of the camera's picture, so twice is the same as once. All of it goes at any `strength`, and later grades hold to it. {}: the camera had it right",
      },
      exposure: {
        ...exposure,
        description:
          "For `clips`: stops of light for a shot made too dark (1) or too bright (-1). Replaces the clip's own `exposure`; 0 clears it",
      },
      places: {
        type: "array",
        minItems: 1,
        maxItems: 40,
        description:
          "Instead of the rest: groups of clips, each in one room, one light and one camera setting, graded as one whatever files they're from. A second camera is a second place. A grade made by hand and a screen stay as they are, even named",
        items: {
          type: "object",
          properties: {
            clips: { type: "array", items: { type: "string" }, description: "Their ids" },
            film: { type: "string", enum: [...FILM_MOODS, "off"] },
            strength: { type: "number", minimum: 0, maximum: 1 },
            light: { type: "string", enum: [...FILM_LIGHTS] },
            cast,
            exposure,
            relight: { type: "number", minimum: 0, maximum: 2.5 },
          },
          required: ["clips"],
        },
      },
      relight: {
        type: "number",
        minimum: 0,
        maximum: 2.5,
        description:
          "For people in shade against something bright, which only somebody who sees the picture can tell from dark skin in good light: stops of light on them, 1 to 1.5 as a rule, through a soft window that follows their faces. For the clips in `clips`. On its own it leaves their grade as it is. 0 takes the window off",
      },
      clip: source("A file's stretch, graded without a project: the reply has its `effect`"),
      base: {
        type: "object",
        description:
          "With `clip`: its `grade` now (no `name`), whose input, exposure, temperature, tint and finishing are kept",
      },
    },
  },
  color_match: {
    type: "object",
    properties: {
      reference: source("The look to match: a video (its shots are read) or a still"),
      clip: source("The footage to give that look: a video stretch or a still"),
      base: {
        type: "object",
        description:
          "The clip's `grade` now (its settings, no `name`). Its input, exposure, temperature, tint and finishing are kept. Default: the identity",
      },
      mode: {
        type: "string",
        enum: [...MATCH_MODES],
        description:
          "`editable` (default): grade settings you can change, with what they can't say kept in a LUT. `exact`: the whole match as one LUT, no settings",
      },
      strength: range(
        "strength",
        "how much of the match, the LUT's `lutMix` and the settings scaled toward none",
      ),
      skinLock: range("skinLock", "degrees skin's hue may move"),
      contentTolerance: range(
        "contentTolerance",
        "0 matches the reference's whole picture, content and all; 1 keeps only what every shot agrees on",
      ),
      smoothness: range("smoothness", "0 follows the samples, 1 is stiff"),
    },
    required: ["reference", "clip"],
  },
  color_lut: {
    type: "object",
    properties: {
      op: {
        type: "string",
        enum: ["list", "import", "export", "hald"],
        description:
          "list: the library's names. import: a .cube, .3dl or Hald CLUT image into the library, or a CDL (.cdl, .cc, .ccc, .edl) as grade settings. export: a grade as a .cube or a CDL. hald: an identity Hald CLUT image to grade in another app",
      },
      path: {
        ...path,
        description:
          "import: the file to read. export and hald: the file to write (.cube; .cc, .ccc or .cdl; .png)",
      },
      name: {
        type: "string",
        description:
          "import: the library name (lower case, digits, dashes). Default: from the file's name",
      },
      grade: { type: "object", description: "export: the `grade` effect's settings, no `name`" },
      format: { type: "string", enum: ["cube", "cdl"], description: "export: the file's kind" },
      size: {
        type: "integer",
        minimum: 2,
        maximum: 65,
        description: "export cube: points a side (default 33)",
      },
      force: {
        type: "boolean",
        description: "export cdl: write the CDL part of a grade that sets more than a CDL holds",
      },
      level: {
        type: "integer",
        minimum: 2,
        maximum: 12,
        description:
          "hald: the level, `level`³ pixels a side (default 8: 512 by 512, 64 points a channel)",
      },
    },
    required: ["op"],
  },
};
