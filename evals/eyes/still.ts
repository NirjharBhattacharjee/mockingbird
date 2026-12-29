/** The middle of a clip in its own shape, on mid-grey where it doesn't fill its place. */
import { toSdrFor } from "../../apps/daemon/src/inspect/hdr.ts";
import { is601 } from "../../apps/daemon/src/inspect/matrix.ts";
import { probe, SQUARE } from "../../apps/daemon/src/inspect/probe.ts";
import { ffmpeg } from "../blind/versions.ts";

export async function whole(clip: string, w: number, h: number, filter = ""): Promise<Uint8Array> {
  const { transfer, seconds, matrix } = await probe(clip);
  const vf = [
    ...[toSdrFor(transfer) ?? "", SQUARE, filter],
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=area:in_color_matrix=${is601(matrix) ? "bt601" : "bt709"}`,
    ...["format=rgb24", `pad=${w}:${h}:-1:-1:0x7c7c7c`],
  ];
  return ffmpeg([
    ...["-ss", String(seconds / 2), "-i", clip, "-frames:v", "1"],
    ...["-vf", vf.filter(Boolean).join(","), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]);
}
