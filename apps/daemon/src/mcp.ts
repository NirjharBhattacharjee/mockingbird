import { resolve } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { CAPTION_STYLE_SCHEMA } from "./captions/style.schema.ts";
import { CAPTIONS_Y, lookCaptions } from "./captions/style.ts";
import { checkEffects } from "./effects/filters.ts";
import { area, fromTo, items, projectOnly, srtText, stretch, within } from "./mcp/args.ts";
import type { Tool } from "./mcp/types.ts";
import { renderInThread } from "./project/thread.ts";
import { render } from "./render/cut.ts";
import { motion, motionHost } from "./render/motion-host.ts";
import { renderProject } from "./render/project.ts";
import { duckFrom, tracked } from "./render/render.schema.ts";
import { BLENDS } from "./render/types.ts";
import { notDraft } from "./runtime.ts";

export { motion, motionHost };

/** The tools still defined here, until each moves to its domain's tools.ts (#300). */
export function engineTools(log: (m: string) => void): Tool[] {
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
  return [
    {
      name: "render",
      description:
        "Render an `edit` project to MP4 (`project`), or cut clips out of one video and join them (`path` and `clips`), for a Short, Reel or long-form video. You choose the clips (cut on word ends from `transcribe` with `words: true`) and write the captions; this runs ffmpeg on the Mac. A project's captions are made from its clips' words when it renders. Returns the new file's path and length. It never overwrites a file.",
      inputSchema: {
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
              "Pictures or videos (b-roll) laid over the whole frame for a stretch of the finished video while the speech carries on, under the text. Scaled to fill; a video's own sound isn't used.",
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
      },
      // Absolute paths, since ffmpeg runs in a temp folder.
      run: (a, call) => {
        const out = a.out === undefined ? undefined : resolve(String(a.out));
        if (out && !a.draft) notDraft(out);
        const given = srtText(a.captions);
        const progress = call && ((f: number) => call.progress(Math.round(f * 1000) / 1000, 1));
        renderInThread(a.project === undefined ? undefined : resolve(String(a.project)), out);
        if (a.project !== undefined) {
          projectOnly(a);
          const soundOnly = !!(a.soundOnly ?? a.sound);
          const at = resolve(String(a.project));
          return renderProject(at, log, out, !!a.draft, soundOnly, progress, given);
        }
        if (a.path === undefined) throw new Error("Give a `project`, or a `path` and `clips`.");
        return render(
          resolve(String(a.path)),
          items(a.clips).map((c, i) => {
            const focus = c.focus as Record<string, unknown> | undefined;
            return {
              ...stretch(c, `clips[${i}]`),
              ...(focus && {
                focus: {
                  x: within(focus.x, 0, 1, `clips[${i}].focus.x`, 0.5),
                  y: within(focus.y, 0, 1, `clips[${i}].focus.y`, 0.5),
                },
              }),
              zoom: within(c.zoom, 1, 4, `clips[${i}].zoom`, 1),
              ...(c.effects === undefined
                ? {}
                : { effects: checkEffects(c.effects, `clips[${i}].effects`) }),
            };
          }),
          {
            // Vertical is the 9:16 frame a project would ask for by size.
            size: a.vertical ? "1080x1920" : undefined,
            split: a.split
              ? {
                  top: area((a.split as Record<string, unknown>).top, "split.top"),
                  bottom: area((a.split as Record<string, unknown>).bottom, "split.bottom"),
                }
              : undefined,
            captions: given,
            captionsY: within(a.captionsY, 0, 1, "captionsY", CAPTIONS_Y),
            captionStyle: captionStyle(lookCaptions(a.captionStyle)),
            texts: items(a.texts).map((t, i) => ({
              text: String(t.text ?? ""),
              ...stretch(t, `texts[${i}]`),
              y: within(t.y, 0, 1, `texts[${i}].y`, CAPTIONS_Y),
            })),
            inserts: items(a.inserts).map((t, i) => ({
              path: resolve(String(t.path)),
              ...stretch(t, `inserts[${i}]`),
              ...(t.box === undefined ? {} : { box: tracked(t.box, `inserts[${i}].box`) }),
              ...(t.blend === undefined ? {} : { blend: String(t.blend) }),
              ...(t.effects === undefined
                ? {}
                : { effects: checkEffects(t.effects, `inserts[${i}].effects`) }),
            })),
            adjust: items(a.adjust).map((t, i) => ({
              ...stretch(t, `adjust[${i}]`),
              effects: checkEffects(t.effects ?? [], `adjust[${i}].effects`),
            })),
            sounds: items(a.audio).map((t, i) => ({
              path: resolve(String(t.path)),
              at: within(t.at, 0, Number.MAX_VALUE, `audio[${i}].at`, 0),
              volume: within(t.volume, 0, 4, `audio[${i}].volume`, 1),
              loop: !!t.loop,
              duck: !!t.duck,
              ...(a.ducking === undefined ? {} : { ducking: duckFrom(a.ducking) }),
            })),
            out,
            draft: !!a.draft,
            progress,
          },
        );
      },
    },
  ];
}
