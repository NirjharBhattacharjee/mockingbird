import { resolve } from "node:path";
import type { MusicParams } from "@mockingbird/motion";
import { within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { MOTION_MAX_SECONDS } from "../motion/run.ts";
import { music } from "./music.ts";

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

/** Render's tools: for now just `music`, the beds render mixes under speech. */
export const renderTools: Tool[] = [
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
