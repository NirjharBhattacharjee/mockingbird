import { toSdrFor } from "../../apps/daemon/src/inspect/hdr.ts";
import { is601 } from "../../apps/daemon/src/inspect/matrix.ts";
import { probe, SQUARE } from "../../apps/daemon/src/inspect/probe.ts";
import type { V3 } from "../../packages/grade/src/inputs.ts";
import { quantiles } from "../../packages/grade/src/stats.ts";
import { LONG } from "../blind/index.ts";
import { ffmpeg } from "../blind/versions.ts";

/** Where a fetched clip's own seconds start: Commons sends from the keyframe before them, up to ten seconds early. */
export const startOf = (seconds: number) => Math.max(0, seconds - LONG);

/**
 * Whether `clip` cuts to another picture in those seconds, its very ends too:
 * found as the engine finds cuts (`inspect/samples.ts`), and a little sooner,
 * as a fault can make one plainer. One grade can't suit both, and an agent
 * that's told of a cut splits the clip.
 */
export async function cutsInside(clip: string): Promise<boolean> {
  const { seconds } = await probe(clip);
  const found = await ffmpeg([
    ...["-ss", String(startOf(seconds)), "-i", clip, "-map", "0:v:0", "-vf"],
    "scale=-2:90:flags=fast_bilinear,scdet=threshold=8,metadata=print:key=lavfi.scd.time:file=-",
    ...["-f", "null", "-"],
  ]);
  return new TextDecoder().decode(found).includes("lavfi.scd.time");
}

/**
 * Whether a clip's middle, before any fault, is too bright to be made too
 * dark: a twentieth of it is near white, or a hundredth burnt. Undoing the
 * shoulder there turns tints nobody can see into a cast nobody planted.
 */
export async function isBright(clip: string): Promise<boolean> {
  const rgb = await whole(clip, 320, 180);
  const lumas: number[] = [];
  let burnt = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const [r, g, b] = [rgb[i], rgb[i + 1], rgb[i + 2]] as unknown as V3;
    // The paper round it.
    if (r === 0x7c && g === 0x7c && b === 0x7c) continue;
    lumas.push((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);
    if (Math.max(r, g, b) >= 250) burnt++;
  }
  const [top = 1] = quantiles(lumas, [0.95]);
  return top >= 0.85 || burnt > lumas.length / 100;
}

/** The middle of a fetched clip in its own shape, on mid-grey where it doesn't fill its place. */
export async function whole(clip: string, w: number, h: number, filter = ""): Promise<Uint8Array> {
  const { transfer, seconds, matrix } = await probe(clip);
  const vf = [
    ...[toSdrFor(transfer) ?? "", SQUARE, filter],
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=area:in_color_matrix=${is601(matrix) ? "bt601" : "bt709"}`,
    ...["format=rgb24", `pad=${w}:${h}:-1:-1:0x7c7c7c`],
  ];
  return ffmpeg([
    ...["-ss", String((startOf(seconds) + seconds) / 2), "-i", clip, "-frames:v", "1"],
    ...["-vf", vf.filter(Boolean).join(","), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]);
}
