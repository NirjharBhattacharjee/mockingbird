import { callSignal, spawn } from "@mockingbird/motion/children";
import type { Clip } from "./types.ts";

type Picture = { codec: string; pix: string; size: string };

/** What ffmpeg hands on from a hardware decoder: `nv12`, `p010le` and the like, where its own give `yuv420p`. */
const FROM_HARDWARE = /\bfmt:(nv\d|p[0-4]1\d)/;

/** What's been found out, by the kind of picture: the hardware goes by that, not by the file. */
const known = new Map<string, boolean>();

/**
 * Whether `file` is worth fewer decoder threads (#1404): H.264 or HEVC over 1080p, which this
 * computer's hardware decodes. ffmpeg opens a thread for each core all the same, and each holds
 * frames of its own: with two, a 4K clip brought to 1080p took a quarter less memory, as fast.
 * Without the hardware those threads do the work, and only ffmpeg knows which it will be, as it
 * opens the file, so it's asked for the first frame: 0.2 s for a phone's HEVC, 1 s for a big H.264,
 * once for each kind of picture. Smaller ones would save 40 MB, and ProRes nothing, so they aren't
 * asked about. When in doubt it's false, and all is as it was.
 */
export async function inHardware(file: string, { codec, pix, size }: Picture): Promise<boolean> {
  const [w = 0, h = 0] = size.split("x").map(Number);
  if (!/^(h264|hevc)$/.test(codec) || w * h <= 1920 * 1088) return false;
  const key = `${codec} ${pix} ${size}`;
  const before = known.get(key);
  if (before !== undefined) return before;
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-nostats", "-hwaccel", "auto", "-threads", "2", "-i", file],
      ...["-map", "0:v:0", "-vf", "showinfo", "-frames:v", "1", "-f", "null", "-"],
    ],
    { stderr: "pipe" },
  );
  const said = await new Response(proc.stderr).text();
  const hardware = (await proc.exited) === 0 && FROM_HARDWARE.test(said);
  // A cancelled one says nothing about the next.
  if (callSignal()?.aborted) return false;
  known.set(key, hardware);
  return hardware;
}

/** Marks the `clips` that the hardware decodes. `of` says what a clip's file is. */
export async function markHardware<C extends Clip>(clips: C[], of: (clip: C) => Picture) {
  // One at a time, so clips of a kind ask once.
  for (const c of clips) if (await inHardware(c.path as string, of(c))) c.hardware = true;
}
