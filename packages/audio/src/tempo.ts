/**
 * How much sooner than its place atempo plays sound at `speed`, in seconds of what goes in: what to
 * put in front of it. A quarter of its window for each step below 1 (#1251). Above 1, speech is on
 * its place as it is, though a steady tone's middle is 5 or 6 ms early.
 */
export function early(speed: number): number {
  let sum = 0;
  // A second step's is as much longer as the first has made the sound.
  for (let [left, by] = [speed, 1]; left > 0 && left < 1; [left, by] = [left / 0.5, by * 0.5])
    sum += by;
  return (sum * WINDOW) / 4;
}

/** atempo's window at 48 kHz, in seconds: 2048 samples, the power of two above a 24th of a second. */
const WINDOW = 2048 / 48_000;

/** ffmpeg atempo steps, each within its supported 0.5–2 range. */
export function tempo(speed: number): string {
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error("Audio speed must be finite and positive");
  // atempo is early at its own speed too.
  if (speed === 1) return "anull";
  const steps: number[] = [];
  let left = speed;
  while (left > 2) {
    steps.push(2);
    left /= 2;
  }
  while (left < 0.5) {
    steps.push(0.5);
    left /= 0.5;
  }
  steps.push(Number(left.toFixed(6)));
  const filters = steps.map((s) => `atempo=${s}`).join(",");
  // At another rate its window is another length.
  return speed < 1 ? `aresample=48000,${filters}` : filters;
}
