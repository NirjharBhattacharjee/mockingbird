// The input schemas of the inspect tools, kept out of tools.ts for its size.

const path = { type: "string", description: "Absolute path to the file" };

export const INPUT = {
  measure: { type: "object", properties: { path }, required: ["path"] },
  frames: {
    type: "object",
    properties: {
      path,
      every: {
        type: "number",
        description: "Seconds between stills, one frame or more (default 60)",
      },
      sheet: {
        type: "boolean",
        description: "One picture of the stills in a grid, with their times",
      },
      from: { type: "number", description: "Start, in seconds from the start of the file" },
      to: { type: "number", description: "End, in seconds from the start of the file" },
    },
    required: ["path"],
  },
  scenes: {
    type: "object",
    properties: {
      path,
      from: { type: "number", description: "Start, in seconds from the start of the file" },
      to: { type: "number", description: "End, in seconds from the start of the file" },
      threshold: {
        type: "number",
        minimum: 0.5,
        maximum: 100,
        description: "0.5-100 (default 10)",
      },
    },
    required: ["path"],
  },
  scopes: {
    type: "object",
    properties: {
      path,
      from: { type: "number", description: "Start, in seconds from the start of the file" },
      to: { type: "number", description: "End, in seconds (default the end)" },
      every: { type: "number", description: "Seconds between frames (default 1)" },
      targets: {
        type: "boolean",
        description: "Print a graded talking head's usual range beside each number (default off)",
      },
      grade: {
        type: "object",
        description:
          "Measure the picture through this grade: the `grade` effect's settings, without its name",
      },
      detail: {
        type: "boolean",
        description:
          "Add RGB 1st/99th percentiles, each zone's mean in Oklab and 12 hue sectors (default off)",
      },
      reference: {
        type: "object",
        description: "Compare the picture with this video or still, in words to act on",
        properties: {
          path,
          from: { type: "number", description: "Start, in seconds from the start of the file" },
          to: { type: "number", description: "End, in seconds (default the end)" },
        },
        required: ["path"],
      },
      images: {
        type: "boolean",
        description:
          "Write the waveform, RGB parade, vectorscope and histogram as PNGs (default off)",
      },
    },
    required: ["path"],
  },
  pauses: {
    type: "object",
    properties: {
      path,
      from: { type: "number", description: "Start, in seconds from the start of the file" },
      to: { type: "number", description: "End, in seconds (default the end)" },
      noise: {
        type: "number",
        description: "Quieter than this is a pause, in dB (default -35)",
      },
      shortest: {
        type: "number",
        description: "Shortest pause to report, in seconds (default 0.25)",
      },
      minPause: {
        type: "number",
        description: "Shortest pause to cut, in seconds (default 0.4)",
      },
      margin: {
        type: "number",
        description: "Kept into each cut pause, in seconds (default 0.15)",
      },
    },
    required: ["path"],
  },
  audio_stats: {
    type: "object",
    properties: {
      path,
      from: { type: "number", description: "Start, in seconds from the start of the file" },
      to: { type: "number", description: "End, in seconds from the start of the file" },
    },
    required: ["path"],
  },
  sync: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description: "The recordings, the first as the reference",
      },
      window: {
        type: "number",
        description:
          "Seconds of each to compare, 10 to 1200 (default 120); offsets up to half of it are found",
      },
    },
    required: ["paths"],
  },
  track: {
    type: "object",
    properties: {
      path: { type: "string" },
      from: { type: "number", description: "Seconds where the box is given, or the matte starts" },
      to: { type: "number", description: "Seconds to follow it to, or the matte ends" },
      matte: {
        type: "string",
        description:
          "Instead of `box`: absolute path of a new file ending in -matte.mp4, for the person's matte",
      },
      box: {
        type: "object",
        description: "Where the subject is at `from`",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          w: { type: "number" },
          h: { type: "number" },
        },
        required: ["x", "y", "w", "h"],
      },
    },
    required: ["path", "from", "to"],
  },
};
