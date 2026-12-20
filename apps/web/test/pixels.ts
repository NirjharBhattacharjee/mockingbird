/** Picture maths the colour page tests share: ffmpeg, a mean difference, and the player's overlay crop. */

/** Runs ffmpeg and returns what it wrote to stdout. */
export const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};

/** The mean absolute difference of two equal-sized RGB byte buffers, in 255. */
export const meanDiff = (a: Buffer, b: Buffer) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] as number) - (b[i] as number));
  return sum / a.length;
};

/**
 * What the player draws over its picture: the "Ungraded · 0:01.0" badge at the top, Chrome's
 * native controls and their shadow along the bottom, and the rounded corners. Their look
 * changes from run to run on a loaded runner (CI read 12.98 or 15.08 on Windows, 13.23 or
 * 15.46 on Linux, from the same code), so a page screenshot is cropped, with the render's frame,
 * to what's under none of them.
 */
export const inside = "crop=iw*0.9:ih*0.68:iw*0.05:ih*0.1";
