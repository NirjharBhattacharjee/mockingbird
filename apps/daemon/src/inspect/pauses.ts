/**
 * The playbooks' measurements as engine code (#158), so they run on every OS
 * and reach every agent over MCP: the pauses in a video's sound, the clips
 * that keep the speech between them, and a finished video's size, length and
 * loudness. These replace plugin/skills/retention-editing/scripts/pauses.sh
 * and clips.sh and style-match/scripts/measure.sh, number for number. A
 * video's cuts come from the `scenes` tool.
 */

import { onClock, sawTracks, soundInput, startsOf, TRACK } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";

/** A pause, in seconds of the source, rounded to hundredths as the scripts printed. */
export type Pause = { start: number; end: number; length: number };

const hundredths = (n: number) => Math.round(n * 100) / 100;

/**
 * The pauses in ffmpeg's `silencedetect` log, `offset` seconds added (where
 * the scan started). A pause still open when the log ends (ffmpeg 3.4 prints
 * no `silence_end` for a scan that ends in silence) runs to `end`, when given.
 */
export function parseSilence(log: string, offset = 0, end?: number): Pause[] {
  const pauses: Pause[] = [];
  let start: number | undefined;
  for (const line of log.split("\n")) {
    const opened = line.match(/silence_start: (-?[\d.]+)/);
    if (opened) start = Number(opened[1]) + offset;
    const closed = line.match(/silence_end: (-?[\d.]+) \| silence_duration: ([\d.]+)/);
    if (closed && start !== undefined) {
      pauses.push({
        start: hundredths(start),
        end: hundredths(Number(closed[1]) + offset),
        length: hundredths(Number(closed[2])),
      });
      start = undefined;
    }
  }
  if (start !== undefined && end !== undefined && end > start) {
    pauses.push({
      start: hundredths(start),
      end: hundredths(end),
      length: hundredths(end - start),
    });
  }
  return pauses;
}

/**
 * The stretches from `from` to `to` that `pauses` at least `min` seconds long
 * leave, each kept `margin` seconds into the pause either side: render's
 * clips. A stretch of 0.3 s or less (a word before a pause) is joined to the
 * next rather than dropped, so no speech is lost; the last is kept whatever
 * its length. Pauses ffmpeg reports as two that touch are one.
 */
export function clipsFrom(
  pauses: Pause[],
  from: number,
  to: number,
  { min = 0.4, margin = 0.15 }: { min?: number; margin?: number } = {},
): { from: number; to: number }[] {
  const joined: { start: number; end: number }[] = [];
  for (const { start, end } of pauses) {
    const last = joined.at(-1);
    if (last && start - last.end < 0.05) last.end = end;
    else joined.push({ start, end });
  }
  const clips: { from: number; to: number }[] = [];
  let at = from;
  let pending: number | undefined;
  const keep = (a: number, b: number) => {
    const begin = pending ?? a;
    if (b - begin > 0.3) {
      clips.push({ from: hundredths(begin), to: hundredths(b) });
      pending = undefined;
    } else pending = begin;
  };
  for (const { start, end } of joined) {
    if (end - start < min) continue;
    // A scan that opens in silence (a `from` inside a pause, as a page of
    // `pauses` does) finds that pause at `from`: skip its far side, don't
    // hold a margin-long slice over and glue it onto the next clip. A start
    // within rounding of `from` (hundredths, so 0.01 off, not a word's width)
    // counts; the clip never starts before `from`.
    if (start - from < 0.02 && at === from && pending === undefined)
      at = Math.max(from, end - margin);
    else {
      keep(at, start + margin);
      at = end - margin;
    }
  }
  if (pending !== undefined) at = pending;
  if (to - at > 0) clips.push({ from: hundredths(at), to: hundredths(to) });
  return clips;
}

/** Runs ffmpeg or ffprobe and returns what it wrote, or throws with the end of its error. */
async function run(argv: string[], what: string): Promise<{ out: string; err: string }> {
  const proc = spawn(argv, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${what}: ${err.trim().split("\n").slice(-3).join(" ")}`);
  return { out, err };
}

/**
 * The pauses in `path`'s sound from `from` to `to` seconds (default all of
 * it): quieter than `noise` dB for at least `shortest` seconds.
 */
export async function findPauses(
  path: string,
  {
    from = 0,
    to,
    noise = -35,
    shortest = 0.25,
  }: { from?: number; to?: number; noise?: number; shortest?: number } = {},
): Promise<Pause[]> {
  const { input, cut, after } = await soundInput(path, { from, to });
  // A range that ends before the sound does is silent up to there, though a gap has nothing to
  // read (#1122). apad's silence has no times when nothing was read at all.
  const { end: last = 0 } = await startsOf(path);
  const left = to === undefined ? 0 : Math.min(to, last) - from;
  const pad = left > 0 ? `,apad=whole_dur=${left.toFixed(6)},asetpts=N/SR/TB` : "";
  const { err } = await run(
    [
      ...["ffmpeg", "-hide_banner", "-nostats", "-nostdin", ...input],
      ...[
        "-map",
        `0:${TRACK}`,
        "-af",
        `${cut}${onClock()}${pad},silencedetect=noise=${noise}dB:d=${shortest}`,
        "-f",
        "null",
        "-",
      ],
      ...after,
    ],
    `ffmpeg couldn't read the sound in ${path}`,
  );
  // Where the scan stopped: `to` or the end of the file ffmpeg reported, whichever is first.
  const [, h, m, sec] = err.match(/Duration: (\d+):(\d+):([\d.]+)/) ?? [];
  const length = h === undefined ? undefined : Number(h) * 3600 + Number(m) * 60 + Number(sec);
  const end = to === undefined ? length : length === undefined ? to : Math.min(to, length);
  return parseSilence(err, from, end);
}

/** A file's length in seconds, and its picture's size as `WxH` (undefined with no picture). */
async function probeFile(path: string): Promise<{ seconds: number; size?: string }> {
  const { out } = await run(
    [
      ...[
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,width,height",
      ],
      ...["-of", "json", path],
    ],
    `ffprobe couldn't read ${path}`,
  );
  const { format, streams = [] } = JSON.parse(out) as {
    format?: { duration?: string };
    streams?: { codec_type: string; width?: number; height?: number }[];
  };
  sawTracks(path, streams.filter((s: { codec_type?: string }) => s.codec_type === "audio").length);
  const picture = streams.find((s) => s.codec_type === "video");
  return {
    seconds: Number(format?.duration ?? 0),
    size: picture?.width ? `${picture.width}x${picture.height}` : undefined,
  };
}

/** A finished video's size, length and loudness (EBU R128 integrated, true peak), for `style-match`. */
export async function measure(path: string): Promise<string> {
  const { seconds, size } = await probeFile(path);
  // A video with no sound still has a size and a length.
  const heard = await run(
    [
      "ffmpeg",
      "-hide_banner",
      "-nostats",
      "-nostdin",
      "-i",
      path,
      "-map",
      `0:${TRACK}`,
      "-af",
      "ebur128=peak=true:framelog=quiet",
      "-f",
      "null",
      "-",
    ],
    `ffmpeg couldn't read the sound in ${path}`,
  ).catch(() => undefined);
  const err = heard?.err ?? "";
  const summary = err.slice(err.lastIndexOf("Summary:"));
  const integrated = summary.match(/I:\s+(-?[\d.]+|-inf) LUFS/)?.[1] ?? "?";
  const peak = summary.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/)?.[1] ?? "?";
  return [
    `size ${size ?? "no picture"}`,
    `length ${seconds.toFixed(1)}s`,
    heard ? `loudness ${integrated} LUFS, true peak ${peak} dBTP` : "loudness: no sound",
    "cuts: call `scenes` on the same file",
  ].join("\n");
}

/** The most pauses one `pauses` call lists (#355). */
export const MAX_PAUSES = 100;

/**
 * How many pauses page 1 lists. The break is at a pause where the next call,
 * which opens on that pause and skips to its far side, gives the clips the
 * unpaged scan would: not one the rounded numbers make too short, or that
 * would leave a short piece pending, or that the rescan could miss when it
 * starts a hair into it (a pause within 0.015 s of `shortest`). Tried from
 * MAX_PAUSES down; with none, MAX_PAUSES.
 */
function pageBreak(
  found: Pause[],
  from: number,
  end: number,
  opts: { min: number; margin: number; shortest?: number },
): number {
  const whole = JSON.stringify(clipsFrom(found, from, end, opts));
  for (let k = MAX_PAUSES; k > 0; k--) {
    const next = found[k];
    if (!next || next.end - next.start - 0.015 < (opts.shortest ?? 0)) continue;
    const joined = [
      ...clipsFrom(found.slice(0, k), from, next.start + opts.margin, opts),
      ...clipsFrom(found.slice(k), next.start, end, opts),
    ];
    if (JSON.stringify(joined) === whole) return k;
  }
  return MAX_PAUSES;
}

/**
 * The `pauses` tool's text: a header, one line a pause, then `render`'s clips.
 * Past MAX_PAUSES the list stops where the next pause starts and the clips
 * `margin` seconds into it; the text says the `from` to call again with, and
 * the clips of the two calls join into the unpaged ones.
 */
export function pauseReport(
  found: Pause[],
  from: number,
  end: number,
  opts: { min: number; margin: number; shortest?: number },
): string {
  if (!found.length)
    return `no pauses\n\nclips: ${JSON.stringify(clipsFrom(found, from, end, opts))}`;
  const k = found.length > MAX_PAUSES ? pageBreak(found, from, end, opts) : found.length;
  const next = found[k];
  const shown = found.slice(0, k);
  const stop = next ? next.start : end;
  // The page's last clip runs margin seconds into the next pause, as it would
  // unpaged; the next call opens on that pause and skips to its far side.
  const clipEnd = next && next.end - next.start >= opts.min ? stop + opts.margin : stop;
  const clips = clipsFrom(shown, from, clipEnd, opts);
  const lines = shown.map(
    (p) => `${p.start.toFixed(2)} ${p.end.toFixed(2)} ${p.length.toFixed(2)}`,
  );
  const total = `${found.length} pause${found.length === 1 ? "" : "s"}`;
  const left = next
    ? `\n\n${found.length - k} more pauses left out, and the clips stop at ${stop.toFixed(2)} s. Call again with \`from\`: ${stop.toFixed(2)} for the rest.`
    : "";
  return `${total}, start end length (s):\n${lines.join("\n")}${left}\n\nclips: ${JSON.stringify(clips)}`;
}
