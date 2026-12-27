import { statSync } from "node:fs";
import { TRACK, tracksOf } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";
import { fineClock } from "../clock.ts";
import { clockOf } from "./clock.ts";
import { partsOf } from "./parts.ts";
import { isStream } from "./stream.ts";

/** A track whose loudest sample is under this, in dBFS, holds nothing anyone would hear. */
const SILENT = -60;

/** Whether the track every tool uses is silent, by file as it was read. */
const heard = new Map<string, boolean>();

async function silent(path: string): Promise<boolean> {
  const file = statSync(path);
  const key = JSON.stringify([path, file.size, file.mtimeMs]);
  const known = heard.get(key);
  if (known !== undefined) return known;
  const proc = spawn(
    [
      ...["ffmpeg", "-hide_banner", "-nostats", "-nostdin", "-i", path],
      ...["-map", `0:${TRACK}`, "-af", "volumedetect", "-f", "null", "-"],
    ],
    { stderr: "pipe" },
  );
  const log = await new Response(proc.stderr).text();
  // A track ffmpeg can't read isn't called silent: the tool that reads it says what's wrong.
  if ((await proc.exited) !== 0) return false;
  const loudest = /max_volume: (-?[\d.]+) dB/.exec(log)?.[1];
  // No level at all: not one sample.
  const found = loudest === undefined || Number(loudest) < SILENT;
  heard.set(key, found);
  return found;
}

/**
 * What a tool adds to its answer about an MPEG-TS it can't use as it was recorded (#1231): one with
 * a recording joined on whose tracks have other numbers, which ffmpeg leaves out, or with a gap its
 * copy has and the recording doesn't.
 */
export async function streamNote(path: string): Promise<string> {
  if (!isStream(path)) return "";
  const clock = await clockOf(path);
  const { gaps } = clock;
  // Nothing is left out when each recording can be read and joined on (#1271).
  const unused = (await partsOf(path)) ? undefined : clock.unused;
  const at = gaps.map((g) => `${g.seconds.toFixed(1)} s at [${fineClock(g.at * 1000)}]`);
  return [
    ...(unused
      ? [
          `Note: partway through ${path} the track numbers change, as where two recordings were joined. ${unused.seconds.toFixed(1)} s of ${unused.what} after that isn't used. To use it, split it off and work from both files: ffmpeg -skip_initial_bytes ${unused.byte} -i in.ts -c copy rest.ts`,
        ]
      : []),
    ...(at.length
      ? [
          `Note: the clock of ${path} starts again partway, and mockingbird reads it with nothing in it for ${at.join(", ")}. The recording has no such gap: cut around it.`,
        ]
      : []),
  ]
    .map((note) => `\n\n${note}`)
    .join("");
}

/**
 * What a tool adds to its answer about a file with more than one sound track
 * (#1100): how many, which is used, whether that one is silent and how to use
 * another. Nothing for any other file, which costs no run of ffmpeg or, once a
 * tool has read it, of ffprobe.
 */
export async function trackNote(path: string): Promise<string> {
  const said = await streamNote(path);
  // Joined recordings have a track each, one after another: ffmpeg counts them all.
  const tracks = (isStream(path) && (await partsOf(path))?.sounds) || (await tracksOf(path));
  // A recording joined on has its own sound track, which can't be picked the way below.
  if (tracks < 2 || said.includes("isn't used")) return said;
  const quiet = (await silent(path)) ? ", and it's silent" : "";
  return `${said}\n\nNote: ${path} has ${tracks} sound tracks. Only the first is used${quiet}. To use another, make a copy with just that one and work from the copy (the second: ffmpeg -i in -map "0:v?" -map 0:a:1 -c copy out.mkv).`;
}

/** `trackNote` for each file among `paths`, once. */
export const trackNotes = async (paths: string[]) =>
  (await Promise.all([...new Set(paths)].map(trackNote))).join("");
