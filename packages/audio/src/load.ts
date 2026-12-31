import { killOnAbort, ownGroup, watched } from "./children.ts";
import { onClock, soundInput, TRACK } from "./track.ts";
import { type PcmAudio, readWavFile, WavFormatError, wavFormat } from "./wav.ts";

export class AudioDecodeError extends Error {
  override name = "AudioDecodeError";
}

export type DecodeOptions = {
  ffmpeg?: string;
  sampleRate?: number;
  /** Seconds into the file to start and stop decoding (ffmpeg's -ss and -to). */
  from?: number;
  to?: number;
  /** Kills ffmpeg, and anything it started, when it aborts. */
  signal?: AbortSignal;
};

export async function decodeWithFfmpeg(
  path: string,
  { ffmpeg = "ffmpeg", sampleRate = 16000, from, to, signal }: DecodeOptions = {},
): Promise<PcmAudio> {
  signal?.throwIfAborted();
  const { input, cut, after } = await soundInput(path, { from, to });
  signal?.throwIfAborted();
  let proc: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">>;
  try {
    proc = Bun.spawn(
      [
        ffmpeg,
        ...["-nostdin", "-hide_banner", "-loglevel", "error"],
        ...[...input, "-map", `0:${TRACK}`],
        // In mono at its own rate before the silence is added, which then costs less.
        // In 16-bit: ffmpeg mixes stereo down 3 dB louder in floating point.
        "-af",
        `${cut}aresample=${sampleRate},aformat=sample_fmts=s16:channel_layouts=mono,${onClock()}`,
        ...["-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", String(sampleRate), "-"],
        ...after,
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: ownGroup(signal) },
    );
  } catch (error) {
    throw new AudioDecodeError(`could not run ${ffmpeg}: ${String(error)}`);
  }

  const killed = killOnAbort(proc, signal);
  watched(proc, [ffmpeg, "-"]);
  const [pcm, stderr, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).finally(killed);
  if (code !== 0) throw new AudioDecodeError(`ffmpeg exited with ${code}: ${stderr.trim()}`);
  return { sampleRate, samples: new Int16Array(pcm, 0, Math.floor(pcm.byteLength / 2)) };
}

/** Reads 16 kHz mono PCM16 WAVs directly; converts anything else with ffmpeg. */
export async function loadAudio(path: string, options: DecodeOptions = {}): Promise<PcmAudio> {
  const sampleRate = options.sampleRate ?? 16000;
  // Only a WAV is read whole: a phone video can be gigabytes.
  // As bytes: the size in bytes 4-7 can decode as one UTF-8 character and shift "WAVE".
  const head = Buffer.from(await Bun.file(path).slice(0, 12).arrayBuffer());
  const whole = options.from === undefined && options.to === undefined;
  if (
    whole &&
    head.toString("latin1", 0, 4) === "RIFF" &&
    head.toString("latin1", 8, 12) === "WAVE"
  ) {
    // Its header says whether ffmpeg has to convert it, before all of it is read (#1357).
    const format = await wavFormat(path);
    if (format && !(format.mono16 && format.sampleRate === sampleRate)) {
      return decodeWithFfmpeg(path, { ...options, sampleRate });
    }
    try {
      const audio = await readWavFile(path);
      if (audio.sampleRate === sampleRate) return audio;
    } catch (error) {
      if (!(error instanceof WavFormatError)) throw error;
    }
  }
  return decodeWithFfmpeg(path, { ...options, sampleRate });
}
