import { statSync } from "node:fs";
import { TRACK, tracksOf } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";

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
 * What a tool adds to its answer about a file with more than one sound track
 * (#1100): how many, which is used, whether that one is silent and how to use
 * another. Nothing for any other file, which costs no run of ffmpeg or, once a
 * tool has read it, of ffprobe.
 */
export async function trackNote(path: string): Promise<string> {
  const tracks = await tracksOf(path);
  if (tracks < 2) return "";
  const quiet = (await silent(path)) ? ", and it's silent" : "";
  return `\n\nNote: ${path} has ${tracks} sound tracks. Only the first is used${quiet}. To use another, make a copy with just that one and work from the copy (the second: ffmpeg -i in -map "0:v?" -map 0:a:1 -c copy out.mkv).`;
}

/** `trackNote` for each file among `paths`, once. */
export const trackNotes = async (paths: string[]) =>
  (await Promise.all([...new Set(paths)].map(trackNote))).join("");
