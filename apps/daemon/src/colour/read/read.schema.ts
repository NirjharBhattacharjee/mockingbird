// The input schema of color_read, in its own folder: a tools.ts takes a schema from nowhere else.
export const INPUT = {
  type: "object",
  properties: {
    project: { type: "string", description: "A project file" },
    clips: {
      type: "array",
      items: { type: "string" },
      description:
        "Only these clips and inserts, by id: a still of each, and no strip (default: all the footage)",
    },
    camera: {
      type: "boolean",
      description:
        "Show what the camera made, through the clip's `input` and nothing else (default false: as the project stands)",
    },
    things: {
      type: "array",
      minItems: 1,
      maxItems: 16,
      description:
        "Measure these in place of showing the clips. Not with `clips` or `camera`: a thing is always read in the camera's picture and as it is now",
      items: {
        type: "object",
        properties: {
          name: {
            type: "string",
            minLength: 1,
            maxLength: 40,
            description:
              "What it is. The same thing in two clips has the same name, and is compared",
          },
          clip: { type: "string", description: "The clip or insert it's in, by id" },
          x: { type: "number", minimum: 0, maximum: 1, description: "0 to 1 across the still" },
          y: { type: "number", minimum: 0, maximum: 1, description: "0 to 1 down it" },
          at: {
            type: "number",
            description: "Seconds of its file (default: the still's moment)",
          },
          is: {
            type: "string",
            pattern: "^(white|grey|#[0-9a-fA-F]{6})$",
            description:
              "Its real colour, if it's known: `white` or `grey` (the same here: neutral), or a hex colour such as a brand's",
          },
        },
        required: ["name", "clip", "x", "y"],
      },
    },
  },
  required: ["project"],
};
