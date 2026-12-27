import { callSignal, spawn } from "@mockingbird/motion/children";
import { clockOf, SAID } from "./clock.ts";
import { seekable } from "./stream.ts";

/** A while with nothing in the copy though the recording goes on: neither picture nor sound, or the one of them it says. */
export type Gap = { at: number; seconds: number; what?: "picture" | "sound" };

/** By the copy, which is a new one when its file changes. */
const known = new Map<string, Gap[]>();

/**
 * Where the copy of the MPEG-TS at `path` has nothing though the recording goes on (#1231). They're
 * read from the copy: whether ffmpeg leaves one, and in which track, hangs on which of a picture and
 * a sound it hands over first where the clock starts again, and guessed from the clock most were
 * wrong (#1291). Only a file that can have one is read for it: 1.3 s for 3.6 GB on an M3's disk.
 */
export async function gapsOf(path: string): Promise<Gap[]> {
  const { passed } = await clockOf(path);
  if (!passed) return [];
  const copy = await seekable(path);
  const had = known.get(copy);
  if (had) return had;
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", "-show_entries", "packet=codec_type,dts_time"],
      ...["-of", "csv=p=0", copy],
    ],
    { stderr: "ignore" },
  );
  const rows = (await new Response(proc.stdout).text()).split("\n");
  if ((await proc.exited) !== 0) {
    callSignal()?.throwIfAborted();
    return [];
  }
  const found = { picture: [] as Gap[], sound: [] as Gap[] };
  for (const [what, type] of [
    ["picture", "video"],
    ["sound", "audio"],
  ] as const) {
    // A step the recording has too is time that passed in it.
    const real = [...passed[what]];
    let last: number | undefined;
    for (const row of rows) {
      const [kind, time] = row.split(",");
      const at = Number.parseFloat(time ?? "");
      if (kind !== type || Number.isNaN(at)) continue;
      const seconds = at - (last ?? at);
      if (seconds > SAID) {
        const same = real.findIndex(
          (p) => seconds < p.seconds + SAID / 2 && seconds > p.seconds - p.piece - SAID / 2,
        );
        if (same < 0) found[what].push({ at: last ?? 0, seconds });
        else real.splice(same, 1);
      }
      last = at;
    }
  }
  const both = (a: Gap, b: Gap) =>
    Math.abs(a.at - b.at) < SAID && Math.abs(a.seconds - b.seconds) < SAID;
  const gaps: Gap[] = [
    ...found.picture.map((p) =>
      found.sound.some((s) => both(p, s)) ? p : { ...p, what: "picture" as const },
    ),
    ...found.sound
      .filter((s) => !found.picture.some((p) => both(p, s)))
      .map((s) => ({ ...s, what: "sound" as const })),
  ].sort((a, b) => a.at - b.at);
  known.set(copy, gaps);
  return gaps;
}
