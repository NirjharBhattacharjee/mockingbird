import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { holed, onClock, startsOf, TRACK } from "@mockingbird/audio";
import { removeFile } from "@mockingbird/motion/children";
import { hit } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";
import { serially } from "../transcript/words.ts";
import { num } from "./camera.ts";
// The sound mixed under a cut's speech.
import { type Duck, duckFilter } from "./duck.ts";
import type { Target } from "./loudness.ts";
import { ffmpeg } from "./run.ts";
import { stamp } from "./stamp.ts";

/** A sound laid under the speech, from `at` seconds into the finished video. */
export type Sound = {
  at: number;
  /** Seconds into its file it starts from: what a trim of its clip's start skipped (#612). */
  skip?: number;
  /** Seconds into its file its sound starts, where ffmpeg wouldn't keep that: see `onTime`. */
  late?: number;
  volume: number;
  loop: boolean;
  duck: boolean;
  ducking?: Duck;
  /** How much louder, in dB, its duck hears the speech than the mix has it: see `atLevel`. */
  heard?: number;
};

/**
 * `sounds` and the gain the speech is mixed at, `gain` being what brings it to LUFS. With the
 * loudness "off" the speech and the sounds are mixed as they are (#977), and only the ducks hear
 * the speech raised, or one's threshold would never be reached on a quiet recording (#212).
 */
export const atLevel = <S extends Sound>(sounds: S[], gain: number, target?: Target) =>
  target === "off"
    ? { sounds: sounds.map((s) => ({ ...s, heard: gain })), gain: 0 }
    : { sounds, gain };

/**
 * `sounds`, each with how `late` its file's own sound starts when the mix has to
 * put that back (#1117): ffmpeg loses it in an MPEG-TS, and a loop has no clock.
 * A loop whose sound stops and goes on is read from a copy with the hole
 * filled, or each time round would come out short (#1142).
 */
export async function onTime<S extends Sound & { path: string }>(sounds: S[]): Promise<S[]> {
  return await Promise.all(
    sounds.map(async (s) => {
      const { sound, lost } = await startsOf(s.path);
      return {
        ...s,
        ...(sound > 0.02 && (s.loop || lost) && { late: sound }),
        ...(s.loop && (await holed(s.path)) && { path: await filled(s.path) }),
      };
    }),
  );
}

/**
 * `path`'s sound from its first sample, with silence in its holes, as a WAV made once and kept in
 * ~/.mockingbird/cache/music/. Looping it inside ffmpeg took 1.2 GB for 45 minutes of it, and
 * failed past 58.
 */
async function filled(path: string): Promise<string> {
  const args = ["-map", `0:${TRACK}`, "-af", `asetpts=PTS-STARTPTS,${onClock()}`];
  const key = createHash("sha256")
    .update(JSON.stringify([stamp(path), args]))
    .digest("hex")
    .slice(0, 32);
  const file = join(mockingbirdHome(), "cache", "music", `${key}.wav`);
  await serially(file, async () => {
    if (hit(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    const part = `${file.slice(0, -4)}.${process.pid}-${randomUUID()}.part.wav`;
    try {
      // Floating point, as the mix is; RF64 once it's past the 4 GB a WAV can say.
      const wav = ["-c:a", "pcm_f32le", "-rf64", "auto", part];
      await ffmpeg(["-i", path, ...args, ...wav], `fill the holes in ${path}'s sound`);
      renameSync(part, file);
    } finally {
      await removeFile(part);
    }
  });
  return file;
}

/** ffmpeg's inputs for `sounds`, in their order. */
export const soundFiles = (sounds: (Sound & { path: string })[]) =>
  sounds.flatMap((s) => [...(s.loop ? ["-stream_loop", "-1"] : []), "-i", s.path]);

/**
 * The filter steps that mix `sounds` (inputs `first`, `first + 1`, …) under
 * the speech, labelled [speech] if there is any and raised by `gain` dB
 * when there's something to mix under it, cut to `length` seconds and
 * left for `level` to bring to LUFS; a batch's, with `whole`, isn't cut. Ends
 * in [a] if there's any sound at all.
 */
export function mixGraph(
  sounds: Sound[],
  {
    speech: audio,
    length,
    first,
    whole = false,
    gain = 0,
  }: { speech: boolean; length: number; first: number; whole?: boolean; gain?: number },
): string[] {
  const ducked = sounds.filter((s) => s.duck).length;
  const keyLabels = sounds.flatMap((s, i) => (s.duck ? [`[key${i}]`] : [])).join("");
  // The speech brought to LUFS first (`gain`, from speechGain), so a sound's
  // volume and the duck's threshold mean the same on any recording (#212).
  const lift =
    audio && sounds.length && gain ? [`[speech]volume=${gain.toFixed(2)}dB[lifted]`] : [];
  const source = lift.length ? "[lifted]" : "[speech]";
  const speech = ducked ? "[voice]" : source;
  const keys = audio && ducked ? [`${source}asplit=${ducked + 1}${speech}${keyLabels}`] : [];
  const mixed = sounds.flatMap(({ volume, loop, duck, ducking, heard, late = 0, ...s }, i) => {
    // A loop waits for its sound to start once, before the first time round.
    const wait = loop ? late : 0;
    const at = s.at + Math.max(0, wait - (s.skip ?? 0));
    const skip = Math.max(0, (s.skip ?? 0) - wait);
    const seek = skip ? `atrim=start=${skip},asetpts=PTS-STARTPTS,` : "";
    // On the file's own clock (#879), but not in a loop, where the joins would be gaps too.
    // Joined to nothing of the same sound, or ffmpeg would mix stereo music down to a mono talk.
    // From its first sample, as ffmpeg keeps the start of some files and loses that of others.
    const start = late ? `asetpts=PTS-STARTPTS+${num(late - wait)}/TB,` : "";
    const from = `[${first + i}:${TRACK}]${start}`;
    const read = loop
      ? from
      : `${from}asplit[o${i}][f${i}];[o${i}]atrim=end=0[n${i}];[f${i}]${onClock(`m${i}`)}[t${i}];[n${i}][t${i}]concat=n=2:v=0:a=1,`;
    // A looped sound plays to the end of the video; any other plays once.
    const trim = loop ? `atrim=duration=${num(Math.max(0, length - at))},` : "";
    // adelay gives no times when a cut took the first of the sound, and the delay was lost.
    const timed = seek ? ",asetpts=N/SR/TB" : "";
    const placed = `${read}${seek}${trim}adelay=${Math.round(at * 1000)}:all=1${timed},volume=${volume}`;
    return audio && duck
      ? [`${placed}[s${i}]`, `[s${i}][key${i}]${duckFilter(ducking, heard)}[m${i}]`]
      : [`${placed}[m${i}]`];
  });
  const tracks = [audio && speech, ...sounds.map((_, i) => `[m${i}]`)].filter(Boolean);
  // No sound runs past the picture, even a long one under a silent video.
  // A batch keeps its sound whole: concat pads each clip's sound to its
  // picture, which runs a little over from whole frames, so cutting it to
  // `length` would leave a gap where the next batch joins (#137).
  const level = whole ? "anull[a]" : `atrim=duration=${length}[a]`;
  const sound = tracks.length
    ? [
        tracks.length === 1
          ? `${tracks[0]}${level}`
          : `${tracks.join("")}amix=inputs=${tracks.length}:duration=longest:normalize=0,${level}`,
      ]
    : [];
  return [...lift, ...keys, ...mixed, ...sound];
}
