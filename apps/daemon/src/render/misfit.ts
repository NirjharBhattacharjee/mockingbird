import { spawn } from "./run.ts";

/**
 * What's wrong with a segment's length, or undefined if it has exactly its
 * `frames` and, unless `heard` is undefined, that many frames of sound. What
 * comes after it is placed by those and not by the file, so a wrong one would
 * shift it all (#837). The sound can run past the picture: an L cut on the
 * last clip goes on to its own edge, and the mix cuts it to the picture (#853).
 */
export async function misfit(file: string, frames: number, fps: number, heard?: number) {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-count_packets", "-show_entries"],
      ...["stream=codec_type,nb_read_packets:stream_tags=DURATION", "-of", "json", file],
    ],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return "it can't be read";
  type Stream = { codec_type: string; nb_read_packets?: string; tags?: { DURATION?: string } };
  const streams: Stream[] = JSON.parse(out).streams ?? [];
  const got = Number(streams.find((s) => s.codec_type === "video")?.nb_read_packets ?? 0);
  if (got !== frames) return `it has ${got} frames, not ${frames}`;
  if (heard === undefined) return undefined;
  // "00:00:10.033000000"
  const [h = 0, m = 0, s = 0] = (
    streams.find((s) => s.codec_type === "audio")?.tags?.DURATION ?? ""
  )
    .split(":")
    .map(Number);
  const sound = h * 3600 + m * 60 + s;
  return Math.abs(sound - heard / fps) < 3e-3
    ? undefined
    : `it has ${sound.toFixed(3)} s of sound, not ${(heard / fps).toFixed(3)}`;
}
