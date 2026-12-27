import { CAPTION_FONTS, CAPTION_PRESETS } from "@mockingbird/captions";
import { DUCKING } from "@mockingbird/timeline";
import { checkPath } from "../effects/masks.ts";
import type { TrackPoint } from "../inspect/track.ts";
import { area, fromTo, within } from "../mcp/args.ts";
import { DUCK, type Duck } from "./duck.ts";
import { BLENDS, type Look } from "./types.ts";

/** render's `captionStyle`, and a project's `captions.style` (#276). */
const CAPTION_STYLE_SCHEMA = {
  description: `How the captions and texts look: a preset's name (${Object.keys(CAPTION_PRESETS).join(", ")}; default classic, white Inter 700 with a black outline and the *spoken* word yellow), or an object with \`preset\` and any of: font, weight, upper (capitals, which get 0.06 em of tracking), tracking (em), fill, stroke and active (colours; active is the *spoken* word's), outline (0-0.5 of the text height), shadow, pill (a colour behind the spoken word), maxChars (about this many characters a line), pop (1-1.4: the spoken word that much bigger), keyword (the colour of a word written **like this**, drawn 15% bigger) and look (a motion style's id: its title font and accent, so the approved look sets the captions too). subtitle suits long-form; creator and pill suit Shorts.`,
  oneOf: [
    { type: "string", enum: Object.keys(CAPTION_PRESETS) },
    {
      type: "object",
      properties: {
        preset: { type: "string", enum: Object.keys(CAPTION_PRESETS) },
        font: { type: "string", enum: [...CAPTION_FONTS] },
        weight: { type: "number" },
        upper: { type: "boolean" },
        tracking: { type: "number" },
        fill: { type: "string" },
        stroke: { type: "string" },
        active: { type: "string" },
        pill: { type: "string" },
        outline: { type: "number" },
        shadow: { type: "boolean" },
        maxChars: { type: "number" },
        pop: { type: "number" },
        keyword: { type: "string" },
        look: { type: "string" },
      },
      additionalProperties: false,
    },
  ],
};

const path = { type: "string", description: "Absolute path to the file" };
const areaSchema = {
  type: "object",
  properties: {
    x: { type: "number" },
    y: { type: "number" },
    w: { type: "number" },
    h: { type: "number" },
  },
  required: ["x", "y", "w", "h"],
};

/** The `render` tool's input. */
export const RENDER_INPUT = {
  type: "object",
  properties: {
    soundOnly: {
      type: "boolean",
      description:
        "A project's sound alone, as <name>-sound-N.m4a at -14 LUFS, to check the mix (speech, music, effects) without rendering the picture",
    },
    sound: { type: "boolean", description: "Deprecated: the old name for `soundOnly`" },
    draft: {
      type: "boolean",
      description:
        "A quick preview at half the size, to check the cut before the real render: a project's 4K sources are read from small proxies of the stretches it uses, made once and kept",
    },
    project: {
      type: "string",
      description:
        "Absolute path to a project file from `edit`. Takes the place of everything else but `out`, `draft`, `soundOnly` and `captions` (SRT drawn in place of the captions its words make), and giving any of the rest with it is an error; the video goes beside it as <name>-render-N.mp4",
    },
    path,
    clips: {
      type: "array",
      description: "Stretches of the source to keep, in order, in seconds",
      items: {
        type: "object",
        properties: {
          ...fromTo("the source"),
          focus: {
            type: "object",
            description:
              "The point to keep in frame, 0-1 of the source's width and height (default the middle). Find it with `frames`.",
            properties: { x: { type: "number" }, y: { type: "number" } },
          },
          zoom: {
            type: "number",
            description:
              "Punch in on the focus, 1-4 (default 1). 1.1-1.2 on alternate jump cuts hides them.",
          },
          fit: {
            type: "string",
            enum: ["contain"],
            description:
              "Show the whole picture, on `background`, in place of cropping it to fill the frame: a wide shot in a vertical video. zoom still punches in.",
          },
          background: {
            type: "string",
            description: 'The colour round a `contain` picture, like "#101010" (default black)',
          },
          effects: {
            type: "array",
            items: { type: "object" },
            description: "Effects from the catalog (`effects` lists them), in order",
          },
        },
        required: ["from", "to"],
      },
    },
    vertical: {
      type: "boolean",
      description: "Crop to 9:16 at 1080x1920, around each clip's focus",
    },
    split: {
      type: "object",
      description:
        "Two areas of the source stacked into 1080x1920, each filling half, e.g. a screen recording on top and the webcam below. Areas are { x, y, w, h }, 0-1 of the source's width and height. Clips' focus and zoom don't apply.",
      properties: { top: areaSchema, bottom: areaSchema },
      required: ["top", "bottom"],
    },
    captions: {
      type: "string",
      description:
        "SRT text timed to the finished video, not the source: subtract each clip's start, and add the length of the clips before it. Drawn onto the picture, white with a black outline; a word written *like this* is drawn yellow, and in a cue whose words carry their start, `so <00:00:00,320>this`, as `captions` writes it, each word is drawn yellow from its time to the next's. If they can't be drawn here, a subtitle track and an .srt file beside the video.",
    },
    captionsY: {
      type: "number",
      description:
        "Where the middle of the captions sits, 0-1 of the height (default 0.7). 0.5 puts them on a split's seam.",
    },
    captionStyle: CAPTION_STYLE_SCHEMA,
    texts: {
      type: "array",
      description:
        "More text drawn like the captions over a stretch of the finished video, such as a title for the first seconds. *Words* are yellow here too.",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          ...fromTo("the finished video"),
          y: { type: "number", description: "Its middle, 0-1 of the height (default 0.7)" },
        },
        required: ["text", "from", "to"],
      },
    },
    inserts: {
      type: "array",
      description:
        "Pictures or videos (b-roll) laid over the whole frame for a stretch of the finished video while the speech carries on, under the text. Scaled to fill; a video's own sound isn't used. The clear parts of a transparent .mov (PNG or ProRes 4444) or .webm show the video under it.",
      items: {
        type: "object",
        properties: {
          path,
          ...fromTo("the finished video"),
          box: {
            type: "object",
            description:
              "{x, y, w, h, path?}, 0-1 of the picture: a picture in the picture, filled to the box. path: the points `track` gives, to move the box with a subject (a title that follows someone)",
          },
          blend: {
            type: "string",
            enum: BLENDS,
            description: "How it mixes with the cut under it (whole frame only)",
          },
          effects: {
            type: "array",
            items: { type: "object" },
            description:
              "Effects from the catalog, on the insert alone: chromakey keys a green screen so the cut shows through",
          },
        },
        required: ["path", "from", "to"],
      },
    },
    adjust: {
      type: "array",
      description:
        "Adjustment layers: catalog effects on everything under the text (the clips and the inserts) from `from` to `to` seconds of the finished video",
      items: {
        type: "object",
        properties: {
          ...fromTo("the finished video"),
          effects: { type: "array", items: { type: "object" } },
        },
        required: ["from", "to", "effects"],
      },
    },
    audio: {
      type: "array",
      description:
        "Sounds mixed under the speech: music (`loop`, `duck`, volume about 0.15) or a sound effect at a moment. The result is brought to -14 LUFS, the loudness Shorts, Reels and TikTok play at.",
      items: {
        type: "object",
        properties: {
          path,
          at: { type: "number", description: "Seconds into the finished video (default 0)" },
          volume: { type: "number", description: "0-4 (default 1)" },
          loop: { type: "boolean", description: "Repeat it to the end of the video" },
          duck: { type: "boolean", description: "Turn it down while someone speaks" },
        },
        required: ["path"],
      },
    },
    ducking: {
      type: "object",
      description:
        "How `duck` sounds are turned down (ffmpeg's sidechaincompress): `threshold` 0.000976563-1 of the speech's level that starts it (default 0.04), `ratio` 1-20 (8), `attack` ms to go down (100), `release` ms to come back (500). The result says the values used.",
      properties: {
        threshold: { type: "number", minimum: 0.000976563, maximum: 1 },
        ratio: { type: "number" },
        attack: { type: "number" },
        release: { type: "number" },
      },
    },
    out: {
      type: "string",
      description: "Absolute path for the MP4. Default: <source>-short-N.mp4 beside it",
    },
  },
};

/**
 * `render`'s input in a workspace conversation, which renders only its project files (#1006):
 * what `renderInThread` and `projectOnly` let through. `sound`, the old name, still works there.
 */
export const THREAD_RENDER_INPUT = {
  type: "object",
  properties: {
    project: { type: "string", description: "Absolute path to a project file from `edit`" },
    draft: RENDER_INPUT.properties.draft,
    soundOnly: RENDER_INPUT.properties.soundOnly,
    captions: {
      type: "string",
      description:
        "SRT timed to the finished video, drawn in place of the captions the project's words make",
    },
    out: {
      type: "string",
      description:
        "Absolute path for the MP4, in the conversation's folder. Default: <name>-render-N.mp4 beside the project",
    },
  },
  required: ["project"],
};

/** Render's arguments that need more than mcp/args.ts, checked: a domain's own files can't import that one. */

/** render's `ducking` input, each setting inside sidechaincompress's range. */
export function duckFrom(given: unknown): Duck {
  const d = (given ?? {}) as Record<string, unknown>;
  const read = (k: keyof Duck) => {
    const [min, max] = DUCKING[k];
    return within(d[k], min, max, `ducking.${k}`, DUCK[k]);
  };
  return {
    threshold: read("threshold"),
    ratio: read("ratio"),
    attack: read("attack"),
    release: read("release"),
  };
}

/** An insert's box: an area, and the `path` `track` gives to move it with a subject. */
export function tracked(value: unknown, what: string): NonNullable<Look["box"]> {
  const path = (value as { path?: unknown } | null)?.path;
  if (path === undefined) return area(value, what);
  checkPath(path, `${what}.path`);
  return { ...area(value, what), path: path as TrackPoint[] };
}
