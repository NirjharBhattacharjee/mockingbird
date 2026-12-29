/**
 * `track` with `matte` (#976): the person in a stretch of a video as a file, for a page that puts
 * type behind them or lights only what's round them. The same matte a `subject` mask is, from the
 * same cache, written as a grey H.264 MP4 with every frame a keyframe, so a page's `<video>` can
 * seek to any of them. It's the size of the picture and starts on the frame a clip cut there
 * opens on, so it lies over the video it was made of.
 */
import { rmSync } from "node:fs";
import { maskFile, subjectMask } from "../effects/subject.ts";
import { onScreen } from "../inspect/frames.ts";
import { BT709, toSdrFor } from "../inspect/hdr.ts";
import { firstOf, heldAt } from "../inspect/held.ts";
import { probe, SQUARE } from "../inspect/probe.ts";
import { seekable } from "../inspect/stream.ts";
import { writeInThread } from "../project/thread.ts";
import { MATTE, mockingbirdHome } from "../runtime.ts";
import { withTurn } from "../turn.ts";
import { claim } from "./output.ts";
import type { Fraction } from "./progress.ts";
import { ffmpeg } from "./run.ts";

/** Checks where the matte goes, before anything slow. */
function checkOut(out: string): void {
  if (!MATTE.test(out)) {
    throw new Error(
      `\`matte\` is the file to write, and its name ends in -matte.mp4, such as talk-matte.mp4, so nothing takes it for a finished video; got ${out}.`,
    );
  }
  writeInThread("track", { renders: [out] }, "Put `matte` beside the page that reads it,");
}

/** Writes the matte of `path` from `from` to `to` seconds to `out`, and says what it wrote. */
export async function matteFile(
  path: string,
  { from, to, out }: { from: number; to: number; out: string },
  progress?: Fraction,
): Promise<string> {
  checkOut(out);
  const file = await seekable(path);
  const source = await probe(file);
  if (!source.video) throw new Error(`${path} has no video, only audio.`);
  const { grid, fps } = source;
  const count = Math.max(1, Math.round((to - from) * fps));
  // The frame a clip cut at `from` opens on (#1152): the nearest on a grid, the one on screen off it.
  const held = await heldAt(file, from, source);
  const start =
    held === undefined && grid ? grid.start + firstOf(grid, { from }) / grid.rate : from;
  const { seek, filters } = onScreen(start, held ?? start, 1 / fps, count / fps);
  const sdr = toSdrFor(source.transfer);
  const job = {
    ...{ path: file, from: Number(seek[1] ?? 0), to: start + (count + 1) / fps, size: source.size },
    ...{ fps, home: mockingbirdHome() },
    prefix: `${filters},trim=end_frame=${count},${sdr ? `${sdr},` : ""}${SQUARE},`,
  };
  if (!claim(out)) throw new Error(`${out} already exists; give \`matte\` another name.`);
  try {
    const mask = maskFile(job);
    const [w, h] = source.size.split("x");
    await withTurn(async () => {
      await subjectMask(job, mask, (m) => console.error(m), progress);
      await ffmpeg(
        [
          // At its rate: the mask's own times are rounded to the millisecond.
          ...["-r", String(fps), "-i", mask, "-vf"],
          `scale=${w}:${h}:flags=bicubic+accurate_rnd:out_color_matrix=bt709:out_range=tv,format=yuv420p,${BT709}`,
          ...["-c:v", "libx264", "-preset", "fast", "-crf", "12", "-g", "1"],
          ...["-movflags", "+faststart", out],
        ],
        "write the matte",
      );
    });
  } catch (error) {
    rmSync(out, { force: true });
    throw error;
  }
  const s = (n: number) => Number(n.toFixed(3));
  return `${out}: the person from ${s(from)} to ${s(from + count / fps)} s of ${path}, white on black, ${source.size}, ${count} frames at ${fps} a second. Its 0 s is ${s(from)} s there. A page draws type behind them with it: recipes/behind.html in guide("motion-graphics").`;
}
