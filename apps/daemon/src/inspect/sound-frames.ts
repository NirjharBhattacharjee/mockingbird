import { statSync } from "node:fs";
import { TRACK } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";

/** Where the frames of a file's sound are: one `every` seconds, the first `start` seconds into the file. */
export type SoundFrames = { start: number; every: number };

/**
 * Where a file's sound frames are, from their `times`, rounded to the millisecond, at `rate`
 * samples a second. They're all the same length in most codecs, a whole number of 32 samples, and
 * then half way between how early and how late the rounding puts them is where they are, to a few
 * samples. Undefined when they aren't: Vorbis has long and short ones.
 */
export function framesFrom(times: number[], rate: number): SoundFrames | undefined {
  const first = times[0];
  // Over fewer, a millisecond of rounding could be another length.
  if (first === undefined || times.length < 40 || !(rate > 0)) return;
  const mean = ((times.at(-1) as number) - first) / (times.length - 1);
  const every = (Math.round((mean * rate) / 32) * 32) / rate;
  const starts = times.map((t, i) => t - i * every);
  const [least, most] = [Math.min(...starts), Math.max(...starts)];
  return every > 0 && most - least < 1.1e-3 ? { start: (least + most) / 2, every } : undefined;
}

/**
 * Each file's, by its size and time. Only what a read found, not one still going: that dies with
 * the call it's in, and another render waiting for it would have taken that for the answer.
 */
const known = new Map<string, SoundFrames | undefined>();

/**
 * `framesFrom` the first few seconds of `path`'s sound, where its times are rounded to the
 * millisecond, as a Matroska file's are (#1148). Undefined for any other: its own times are exact.
 * `zero`: the file's start in its own time, which `-ss` counts from. Throws if ffprobe fails or
 * is stopped, which says nothing of the file.
 */
export async function soundFrames(path: string, zero: number): Promise<SoundFrames | undefined> {
  const { size, mtimeMs } = statSync(path);
  const key = JSON.stringify([path, size, mtimeMs]);
  if (!known.has(key)) known.set(key, await reading(path, zero));
  return known.get(key);
}

async function reading(path: string, zero: number): Promise<SoundFrames | undefined> {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-select_streams", TRACK, "-read_intervals", "%+6"],
      ...["-show_entries", "stream=time_base,sample_rate:packet=pts_time", "-of", "json", path],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error(`ffprobe couldn't read the sound of ${path}`);
  const { streams: [sound] = [], packets = [] } = JSON.parse(out);
  if (sound?.time_base !== "1/1000") return;
  const times = (packets as { pts_time?: string }[]).map((p) => Number(p.pts_time) - zero);
  return times.every(Number.isFinite) ? framesFrom(times, Number(sound.sample_rate)) : undefined;
}
