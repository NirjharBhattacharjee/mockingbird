import { holed, onClock, startsOf, TRACK } from "@mockingbird/audio";
import { num } from "./camera.ts";
// The sound mixed under a cut's speech.
import { type Duck, duckFilter } from "./duck.ts";

/** A sound laid under the speech, from `at` seconds into the finished video. */
export type Sound = {
  at: number;
  /** Seconds into its file it starts from: what a trim of its clip's start skipped (#612). */
  skip?: number;
  /** Seconds into its file its sound starts, where ffmpeg wouldn't keep that: see `onTime`. */
  late?: number;
  /** A loop whose file's sound stops and goes on: see `onTime`. */
  holed?: boolean;
  volume: number;
  loop: boolean;
  duck: boolean;
  ducking?: Duck;
};

/**
 * `sounds`, each with how `late` its file's own sound starts when the mix has to
 * put that back (#1117): ffmpeg loses it in an MPEG-TS, and a loop has no clock.
 * And whether a loop's sound is `holed`: each time round would come out short (#1142).
 */
export async function onTime<S extends Sound & { path: string }>(sounds: S[]): Promise<S[]> {
  return await Promise.all(
    sounds.map(async (s) => {
      const { sound, lost } = await startsOf(s.path);
      return {
        ...s,
        ...(sound > 0.02 && (s.loop || lost) && { late: sound }),
        ...(s.loop && (await holed(s.path)) && { holed: true }),
      };
    }),
  );
}

/** ffmpeg's inputs for `sounds`, in their order. */
export const soundFiles = (sounds: (Sound & { path: string })[]) =>
  sounds.flatMap((s) => [...(s.loop && !s.holed ? ["-stream_loop", "-1"] : []), "-i", s.path]);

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
  const mixed = sounds.flatMap(({ volume, loop, duck, ducking, late = 0, holed, ...s }, i) => {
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
    // A loop with a hole is filled first and then goes round in ffmpeg's memory, 23 MB a minute of
    // stereo. ponytail: a file written with the hole filled would do for hours of it.
    const round = loop && holed ? `aloop=loop=-1:size=${2 ** 31 - 1},` : "";
    const read =
      loop && !holed
        ? from
        : `${from}asplit[o${i}][f${i}];[o${i}]atrim=end=0[n${i}];[f${i}]${onClock(`m${i}`)}[t${i}];[n${i}][t${i}]concat=n=2:v=0:a=1,${round}`;
    // A looped sound plays to the end of the video; any other plays once.
    const trim = loop ? `atrim=duration=${num(Math.max(0, length - at))},` : "";
    // adelay gives no times when a cut took the first of the sound, and the delay was lost.
    const timed = seek ? ",asetpts=N/SR/TB" : "";
    const placed = `${read}${seek}${trim}adelay=${Math.round(at * 1000)}:all=1${timed},volume=${volume}`;
    return audio && duck
      ? [`${placed}[s${i}]`, `[s${i}][key${i}]${duckFilter(ducking)}[m${i}]`]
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
