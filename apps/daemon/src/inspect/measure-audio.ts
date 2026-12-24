import { onClock, type PcmAudio, soundInput, startsOf, TRACK } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";

const SAMPLE_RATE = 16000;

/** ebur128's summary figures for a stretch of sound. -Infinity is silence. */
export type Levels = { integrated: number; range: number; samplePeak: number; truePeak: number };

/**
 * One ffmpeg run over `path` from `from` to `to`: ebur128's loudness and peaks
 * on the sound as the file has it, and the 16 kHz mono PCM the other
 * measurements read, split from the same decode. Two runs cost about a
 * quarter more CPU than this, for about the same wall time (#331). The samples match a plain `-ac 1 -ar 16000` decode, to within one step on a few of a cut's.
 * A range in a gap, or before sound that starts late, is silent up to its end (#1122).
 */
export async function measureAudio(
  path: string,
  from?: number,
  to?: number,
): Promise<{ levels: Levels; audio: PcmAudio }> {
  const { input, cut, after } = await soundInput(path, { from, to });
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-nostats"],
      ...input,
      "-filter_complex",
      // aresample before aformat: aformat alone (no aresample in front) downmixes to mono 3 dB louder than -ac 1 after -ss.
      `[0:${TRACK}]${cut}asplit[m][d];[m]ebur128=peak=sample+true:framelog=quiet[o];[d]aresample=${SAMPLE_RATE},aformat=sample_fmts=s16:channel_layouts=mono,${onClock()}[p]`,
      ...["-map", "[o]", "-f", "null", "-"],
      ...["-map", "[p]", "-f", "s16le", "-acodec", "pcm_s16le", "pipe:1"],
      ...after,
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [pcm, said, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`ffmpeg couldn't measure ${path}: ${said.trim().split("\n").at(-1)}`);
  }
  // The summary is at the end; each figure's last match is the summary's.
  const figure = (re: RegExp) => {
    const v = [...said.matchAll(re)].at(-1)?.[1];
    return v === undefined || v === "-inf" ? -Infinity : Number(v);
  };
  const summary = said.slice(said.lastIndexOf("Summary:"));
  const peaks = [...summary.matchAll(/Peak:\s+(-?[\d.]+|-inf) dBFS/g)].map((m) =>
    m[1] === "-inf" ? -Infinity : Number(m[1]),
  );
  const heard = new Int16Array(pcm, 0, Math.floor(pcm.byteLength / 2));
  const { end = 0, length = 0 } = await startsOf(path);
  // The rest of a range the sound goes on after, or of one with nothing in it, as in the file.
  const last = heard.length ? Math.min(to ?? 0, end) : Math.min(to ?? length, length);
  const rest = Math.round((last - (from ?? 0)) * SAMPLE_RATE) - heard.length;
  // Under 20 ms is rounding, not a gap: `onClock` fills none of those either.
  const samples = rest > 0.02 * SAMPLE_RATE ? new Int16Array(heard.length + rest) : heard;
  if (samples !== heard) samples.set(heard);
  const audio = { sampleRate: SAMPLE_RATE, samples };
  // What ebur128 says of real silence: with nothing read at all, it says nothing.
  if (!heard.length) {
    const none = { samplePeak: -Infinity, truePeak: -Infinity };
    return { levels: { integrated: -70, range: 0, ...none }, audio };
  }
  return {
    levels: {
      integrated: figure(/^\s*I:\s+(-?[\d.]+|-inf) LUFS/gm),
      range: figure(/^\s*LRA:\s+(-?[\d.]+|-inf) LU/gm),
      samplePeak: peaks[0] ?? -Infinity,
      truePeak: peaks[1] ?? -Infinity,
    },
    audio,
  };
}
