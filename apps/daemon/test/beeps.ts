import { expect } from "bun:test";

/** Files whose beeps and flashes come at known times, and what finds them in a file. */

export const LENGTH = 16;
/** A 60 ms beep and a white flash at every whole second of the file. */
export const BEEPS = `aevalsrc='0.6*sin(2*PI*1000*t)*lt(mod(t,1),0.06)':s=48000:c=stereo:d=${LENGTH}`;
export const FLASHES = `color=black:s=320x180:r=30:d=${LENGTH},drawbox=c=white:t=fill:enable='lt(mod(t+0.001,1),0.06)'`;
export const X264 = ["-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p"];

export const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-y", "-v", "error", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};
/**
 * Whether this ffmpeg is 8.0, which plays the silence an AAC encoder adds: 21 ms before the sound
 * in an .mkv, where the picture moves with it, and up to 21 ms after it in any file (#1305).
 */
export const PADS = /^ffmpeg version n?8\.0/.test(
  Bun.which("ffmpeg") ? Bun.spawnSync(["ffmpeg", "-version"]).stdout.toString() : "",
);
/** A filter that drops the sound's frames where `when` holds. In ffmpeg 8.0 `aselect` keeps them all (#1305). */
export const without = (when: string) => `asetpts='if(${when},-1e15,PTS)',atrim=start_pts=-1e14`;
/** When each beep starts in `samples`, in seconds. */
export const onsets = (samples: ArrayLike<number>, rate: number, from = 0) => {
  const top = Array.prototype.reduce.call(samples, (m, v) => Math.max(m as number, Math.abs(v)), 0);
  const found: number[] = [];
  let last = -rate;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i] as number) <= Math.max(1e-3, (top as number) / 4)) continue;
    if (i - last > rate / 10) found.push(from + i / rate);
    last = i;
  }
  return found;
};
export const beeps = (file: string) => {
  const raw = ffmpeg(
    "-i",
    file,
    ...["-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
  );
  return onsets(new Float32Array(new Uint8Array(raw).buffer), 48000);
};
export const flashes = (file: string) => {
  const gray = ["-vf", "scale=1:1:flags=area,format=gray", "-fps_mode", "passthrough"];
  const means = [...ffmpeg("-i", file, ...gray, "-f", "rawvideo", "-")];
  return means.flatMap((v, i) => (v > 128 && !((means[i - 1] ?? 0) > 128) ? [i / 30] : []));
};
/** `got` is `want`, each within `by` seconds. */
export const near = (what: string, got: number[], want: number[], by: number) => {
  const off = got.map((t, i) => Math.abs(t - (want[i] ?? Number.POSITIVE_INFINITY)));
  const fine = got.length === want.length && off.every((d) => d <= by);
  const list = (ts: number[]) => ts.map((t) => t.toFixed(3)).join(" ");
  expect(fine ? `${what}: ${list(want)}` : `${what}: ${list(got)}`).toBe(`${what}: ${list(want)}`);
};
export const seconds = (from: number, to: number, lost: readonly number[] = []) =>
  Array.from({ length: LENGTH }, (_, s) => s).filter(
    (s) => s >= from && s < to && !lost.includes(s),
  );
