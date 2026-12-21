/**
 * How far a render is (#567), from ffmpeg's own `-progress` report: the
 * seconds of output it has made, against the length the render knows.
 */

/** Hears how far a render is, 0 to 1. */
export type Fraction = (fraction: number) => void;

/** ffmpeg's flags for a `-progress` report on its stdout, and no other. */
export const PROGRESS = ["-progress", "pipe:1", "-nostats"];

/** How much of a render the encoding is: joining, mixing and levelling the sound come after. */
export const ENCODING = 0.9;

/** How much of a project's render goes before its own: hearing its captions, then drawing its overlay pages (#622). */
export const PREPARING = 0.1;

/** How much of a cached render drawing its caption and text lines is, before the encoding (#622). */
export const DRAWING = 0.05;

/** `heard` told of `from` to `to` of a whole as 0 to 1 of its own. */
export const part = (heard: Fraction | undefined, from: number, to: number) =>
  heard && ((f: number) => heard(from + (to - from) * f));

/**
 * Reads a `-progress` report from `stdout` until it ends, giving `heard` each
 * `out_time_us` in seconds. A time before the last is left out: ffmpeg can step
 * back near the end of a graph that reads a mask (#743).
 */
export async function outTimes(
  stdout: ReadableStream<Uint8Array>,
  heard: (seconds: number) => void,
): Promise<void> {
  let rest = "";
  let last = 0;
  for await (const chunk of stdout.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const us = Number(/^out_time_us=(\d+)$/.exec(line.trim())?.[1]);
      if (!(us >= last)) continue;
      last = us;
      heard(us / 1e6);
    }
  }
}
