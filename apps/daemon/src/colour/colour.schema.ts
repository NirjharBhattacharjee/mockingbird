// The input schemas of the colour tools, kept out of tools.ts for its size.
import { MATCH_MODES, MATCH_RANGES } from "@mockingbird/grade";
import { FILM_MOODS } from "@mockingbird/grade/film";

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

export const INPUT = {
  color_match: {
    type: "object",
    properties: {
      reference: source(
        "The look to match: a video (its shots are read) or a still. Leave it out for a film grade of the clip's own",
      ),
      clip: source("The footage to give that look: a video stretch or a still"),
      base: {
        type: "object",
        description:
          "The clip's `grade` now (its settings, no `name`). Its input, exposure, temperature, tint and finishing are kept. Default: the identity",
      },
      film: {
        type: "string",
        enum: [...FILM_MOODS, "off"],
        description:
          "Without a `reference`: `natural` (default), `moody`, `crisp`, or `off` to only balance",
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
    required: ["clip"],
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
