/**
 * The scopes as pictures (#564), for a person or an agent that reads
 * images: waveform, RGB parade, vectorscope with the skin-tone line, and
 * histogram, each averaged over the frames measured. ffmpeg draws them.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { stillFolder } from "./still-folder.ts";
import { seekable } from "./stream.ts";

/** The pictures `scopeImages` writes, in order. */
export const SCOPE_IMAGES = ["waveform", "parade", "vectorscope", "histogram"] as const;

/**
 * Pixels on the vectorscope's skin-tone line (123° from +Cb toward +Cr),
 * for `geq` on its 256x256 picture: Cb runs right, Cr up, from the centre.
 */
const t = (123 * Math.PI) / 180;
const [cos, sin] = [Math.cos(t).toFixed(4), Math.sin(t).toFixed(4)];
const SKIN = `lte(abs((X-128)*${sin}-(128-Y)*${cos}),0.7)*gt((X-128)*${cos}+(128-Y)*${sin},0)`;
const skinLine = (c: string, v: number) => `${c}='if(${SKIN},${v},${c}(X,Y))'`;

/**
 * The filter graph from one input to the four pictures, averaging `count`
 * frames; `sdr` goes first (an HDR source's tone map, a grade).
 */
export function scopeGraph(step: number, count: number, sdr?: string): string {
  const mix = `tmix=frames=${Math.max(1, Math.min(1024, count))}`;
  return [
    `[0:v]fps=1/${step},${sdr ? `${sdr},` : ""}scale=320:-2,format=yuv444p,split=4[a][b][c][d]`,
    `[a]waveform=intensity=0.2:graticule=green:flags=numbers,${mix}[waveform]`,
    `[b]format=gbrp,waveform=components=7:display=parade:intensity=0.2:graticule=green,${mix}[parade]`,
    `[c]vectorscope=mode=color3:graticule=green:intensity=0.05,${mix},format=rgb24,geq=${[skinLine("r", 255), skinLine("g", 200), skinLine("b", 120)].join(":")}[vectorscope]`,
    `[d]format=gbrp,histogram=display_mode=stack,${mix}[histogram]`,
  ].join(";");
}

/**
 * Writes the four pictures of `path` from `from` to `to` (a frame every
 * `step` seconds) into a new folder (`stillFolder`) and returns their paths.
 */
export async function scopeImages(
  path: string,
  {
    from,
    to,
    step,
    sdr,
    thread,
  }: { from: number; to: number; step: number; sdr?: string; thread?: string },
): Promise<string[]> {
  const file = await seekable(path);
  const span = Math.max(0.04, to - from);
  const dir = stillFolder(thread, "scopes");
  const files = SCOPE_IMAGES.map((name) => join(dir, `${name}.png`));
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", String(from), "-t", String(span)],
      ...["-i", file, "-filter_complex", scopeGraph(step, Math.ceil(span / step), sdr)],
      // The last frame out of each `tmix` is the average of them all.
      ...SCOPE_IMAGES.flatMap((name, i) => [
        "-map",
        `[${name}]`,
        "-update",
        "1",
        files[i] as string,
      ]),
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [why, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`ffmpeg couldn't draw the scopes of ${path}: ${why.trim()}`);
  }
  return files;
}
