import { resolve } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import type { MusicParams } from "@mockingbird/motion";
import { fitted } from "@mockingbird/timeline";
import { CAPTIONS_Y, lookCaptions } from "../captions/style.ts";
import { checkEffects } from "../effects/filters.ts";
import { trackNotes } from "../inspect/tracks.ts";
import { area, items, projectOnly, srtText, stretch, within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { MOTION_MAX_SECONDS } from "../motion/run.ts";
import { renderInThread, threadOf } from "../project/thread.ts";
import { notDraft, notMatte } from "../runtime.ts";
import { render } from "./cut.ts";
import { defaultsNote } from "./defaults.ts";
import { music } from "./music.ts";
import { renderProject } from "./project.ts";
import { duckFrom, RENDER_INPUT, THREAD_RENDER_INPUT, tracked } from "./render.schema.ts";

/** For the motion and screen tools: mcp/ imports only a domain's tools.ts. */
export { motion, motionHost } from "./motion-host.ts";

/** An `energy` argument: a level 0-1, or [seconds, level] points in time order. */
function energy(value: unknown): MusicParams["energy"] {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return within(value, 0, 1, "energy");
  if (!value.length) throw new Error("energy's curve needs at least one [seconds, level] point");
  let last = -1;
  return value.map((point, i) => {
    if (!Array.isArray(point) || point.length !== 2) {
      throw new Error(`energy[${i}] must be [seconds, level]; got ${JSON.stringify(point)}`);
    }
    const at = within(point[0], 0, MOTION_MAX_SECONDS, `energy[${i}][0]`);
    if (at <= last) throw new Error(`energy's points must be in time order; energy[${i}] isn't`);
    last = at;
    return [at, within(point[1], 0, 1, `energy[${i}][1]`)];
  });
}

/** render, and `music`, the beds it mixes under speech. */
export function renderTools(log: (m: string) => void): [render: Tool, music: Tool] {
  const thread = !!threadOf();
  return [
    {
      name: "render",
      description: thread
        ? "Render an `edit` project to MP4, with captions made from its clips' words. Returns the new file's path and length, and never overwrites a file. Another version's draft is cheap: it redraws only what differs (`edit` with `from`)."
        : "Render an `edit` project to MP4 (`project`), or cut clips out of one video and join them (`path` and `clips`), for a Short, Reel or long-form video. You choose the clips (cut on word ends from `transcribe` with `words: true`) and write the captions; this runs ffmpeg on the Mac. A project's captions are made from its clips' words when it renders. Returns the new file's path and length. It never overwrites a file. Another version's draft is cheap: a project copied with `edit`'s `from` redraws only what differs.",
      inputSchema: thread ? THREAD_RENDER_INPUT : RENDER_INPUT,
      // Absolute paths, since ffmpeg runs in a temp folder.
      run: async (a, call) => {
        const out = a.out === undefined ? undefined : resolve(String(a.out));
        if (out) (a.draft ? notMatte : notDraft)(out);
        const given = srtText(a.captions);
        const progress = call && ((f: number) => call.progress(Math.round(f * 1000) / 1000, 1));
        renderInThread(a.project === undefined ? undefined : resolve(String(a.project)), out);
        if (a.project !== undefined) {
          projectOnly(a);
          const soundOnly = !!(a.soundOnly ?? a.sound);
          const at = resolve(String(a.project));
          return renderProject(at, log, out, !!a.draft, soundOnly, progress, given, call?.ask);
        }
        if (a.path === undefined) throw new Error("Give a `project`, or a `path` and `clips`.");
        const path = resolve(String(a.path));
        const clips = items(a.clips).map((c, i) => {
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
            ...fitted(c, `clips[${i}]`),
            ...(c.effects === undefined
              ? {}
              : { effects: checkEffects(c.effects, `clips[${i}].effects`) }),
          };
        });
        const sounds = items(a.audio).map((t, i) => ({
          path: resolve(String(t.path)),
          at: within(t.at, 0, Number.MAX_VALUE, `audio[${i}].at`, 0),
          volume: within(t.volume, 0, 4, `audio[${i}].volume`, 1),
          loop: !!t.loop,
          duck: !!t.duck,
          ...(a.ducking === undefined ? {} : { ducking: duckFrom(a.ducking) }),
        }));
        // Vertical is the 9:16 frame a project would ask for by size.
        const size = a.vertical ? "1080x1920" : undefined;
        const style = captionStyle(lookCaptions(a.captionStyle));
        const inserts = items(a.inserts).map((t, i) => ({
          path: resolve(String(t.path)),
          ...stretch(t, `inserts[${i}]`),
          ...(t.box === undefined ? {} : { box: tracked(t.box, `inserts[${i}].box`) }),
          ...(t.blend === undefined ? {} : { blend: String(t.blend) }),
          ...(t.effects === undefined
            ? {}
            : { effects: checkEffects(t.effects, `inserts[${i}].effects`) }),
        }));
        const texts = items(a.texts).map((t, i) => ({
          text: String(t.text ?? ""),
          ...stretch(t, `texts[${i}]`),
          y: within(t.y, 0, 1, `texts[${i}].y`, CAPTIONS_Y),
        }));
        const said = await render(path, clips, {
          size,
          split: a.split
            ? {
                top: area((a.split as Record<string, unknown>).top, "split.top"),
                bottom: area((a.split as Record<string, unknown>).bottom, "split.bottom"),
              }
            : undefined,
          captions: given,
          captionsY: within(a.captionsY, 0, 1, "captionsY", CAPTIONS_Y),
          captionStyle: style,
          texts,
          inserts,
          adjust: items(a.adjust).map((t, i) => ({
            ...stretch(t, `adjust[${i}]`),
            effects: checkEffects(t.effects ?? [], `adjust[${i}].effects`),
          })),
          sounds,
          out,
          draft: !!a.draft,
          progress,
        });
        // A clip here has no path of its own: they are all cut from `path`.
        const tracks = await trackNotes([path, ...sounds.map((s) => s.path)]);
        const chosen = await defaultsNote({
          size: a.split ? undefined : size,
          clips: clips.map((c, i) => ({ ...c, path, name: `clips[${i}]` })),
          inserts,
          captions: given,
          style,
          asked: { style: a.captionStyle, y: (a.captionsY ?? undefined) as number | undefined },
          texts: texts.map((t, i) => ({
            ...t,
            y: (items(a.texts)[i]?.y ?? undefined) as number | undefined,
            name: `texts[${i}]`,
          })),
          fields: { style: "captionStyle", y: "captionsY" },
        });
        return said + tracks + chosen;
      },
    },
    {
      name: "music",
      description:
        "Background music written as code, with no samples to license: `script` is a generator, a .js module whose `export default function (ctx, params)` schedules sound on `ctx`, an OfflineAudioContext as long as `duration`, with Web Audio nodes (oscillators, filters, gains, buffers of noise, convolvers). It runs in the pinned headless Chrome, in a sandbox with no network. `params` has duration, sampleRate (48000), seed, and the tempo, key and energy given here, for the generator to read. Math.random is seeded from `seed`, so the same arguments make the same track (Chrome's mixer can round the last bits differently between runs, never audibly). Saves a 48 kHz stereo WAV at `out`, brought to -14 LUFS with its peaks held, and never overwrites. Use it as one of render's `audio` tracks (volume about 0.1 to 0.2 under speech, `duck: true`). The plugin's generators and how to choose one are in guide(\"music\").",
      inputSchema: {
        type: "object",
        properties: {
          script: { type: "string", description: "Absolute path to the generator (.js)" },
          duration: { type: "number", description: "Seconds, 1 to 7200" },
          out: { type: "string", description: "Absolute path for the WAV" },
          tempo: { type: "number", description: "Beats a minute, 30 to 240, for the generator" },
          key: { type: "string", description: 'A key for the generator, like "A minor"' },
          energy: {
            description:
              "0 to 1, or a curve of [seconds, level] points in time order, eased between: how busy the music is",
            oneOf: [
              { type: "number" },
              { type: "array", items: { type: "array", items: { type: "number" } } },
            ],
          },
          seed: {
            type: "number",
            description: "Another whole number makes a variation (default 1)",
          },
        },
        required: ["script", "duration", "out"],
      },
      run: async (a) =>
        music(resolve(String(a.script)), resolve(String(a.out)), {
          duration: within(a.duration, 1, MOTION_MAX_SECONDS, "duration"),
          seed: Math.round(within(a.seed, 0, 2 ** 32 - 1, "seed", 1)),
          tempo: a.tempo === undefined ? undefined : within(a.tempo, 30, 240, "tempo"),
          key: a.key === undefined ? undefined : String(a.key).slice(0, 40),
          energy: energy(a.energy),
        }),
    },
  ];
}
