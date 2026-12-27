/** Six stills of an opening, for a judge and for the contact sheets. */
import { rmSync } from "node:fs";
import { frames, run, VIDEO } from "../shots/pictures.ts";

export const STILLS = 6;

/** Which frames of `count`: evenly, from the middle of each sixth. */
export const pick = (count: number) =>
  Array.from({ length: STILLS }, (_, i) => Math.floor(((i + 0.5) * count) / STILLS));

/** Draws the six stills of `clip` as one picture, `across` in a row. */
export async function strip(clip: string, to: string, across: number): Promise<void> {
  const { count } = await frames(clip);
  // A frame can be picked twice when there are under six, and `select` gives it once.
  const list = pick(count)
    .map((n) => `eq(n,${n})`)
    .join("+");
  const graph = `select='${list}',scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,setsar=1,tile=${across}x${STILLS / across}`;
  rmSync(to, { force: true });
  await run([
    ...["ffmpeg", "-v", "error", "-nostdin", ...VIDEO, "-i", clip, "-vf", graph],
    ...["-frames:v", "1", "-update", "1", "-q:v", "2", to],
  ]);
}

/** One picture of several strips, one under the other. */
export async function stack(strips: string[], to: string): Promise<void> {
  rmSync(to, { force: true });
  const inputs = strips.flatMap((file) => ["-i", file]);
  const graph = strips.length > 1 ? ["-filter_complex", `vstack=inputs=${strips.length}`] : [];
  await run([
    ...["ffmpeg", "-v", "error", "-nostdin", ...inputs, ...graph],
    ...["-frames:v", "1", "-update", "1", "-q:v", "2", to],
  ]);
}
