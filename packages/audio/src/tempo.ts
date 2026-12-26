/** A quarter of atempo's window at 48 kHz (2048 samples, the power of two above a 24th of a second), in seconds. */
const EARLY = 512 / 48_000;

/**
 * ffmpeg's atempo, in steps each within the 0.5–2 it takes. On its own each step plays a sound
 * early, by a quarter of its window on average: 6 ms at 1.5 times, 19 ms at half speed (#1251). So
 * it gets that much more in front: the sound's own start, backwards, so nothing from before the cut
 * is heard and it meets the start without a click. atempo also draws a sound out, since it moves
 * whole windows, so it still starts early and ends late, by about 7 ms at 1.5 times and 20 at half
 * speed. Shorter windows put deep voices off pitch.
 * `tag` tells one use from another in the same graph.
 */
export function tempo(speed: number, tag = ""): string {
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
  // How early the last step ends up, in the time of the sound that goes in.
  let [early, by] = [0, 1];
  for (const s of steps) {
    early += EARLY * by;
    by *= s;
  }
  const [a, b, c] = ["a", "b", "c"].map((x) => `[tempo${tag}${x}]`);
  return (
    `aresample=48000,asplit${a}${b};` +
    `${b}atrim=end=${early.toFixed(6)},areverse,asetpts=N/SR/TB${c};` +
    `${c}${a}concat=n=2:v=0:a=1,${steps.map((s) => `atempo=${s}`).join(",")}`
  );
}
