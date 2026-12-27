import { statSync } from "node:fs";
import { callSignal, spawn } from "@mockingbird/motion/children";
import { clockOf } from "./clock.ts";

/**
 * Recordings joined into one MPEG-TS with other track numbers, each read as a file of its own: the
 * bytes of the file it has (#1271). ffmpeg reads only the first one's tracks of the whole, and with
 * `-merge_pmt_versions` puts its last pictures at the very end.
 */

/**
 * How an MPEG-TS is read: as the one it is, and how far in to look for the tracks. At 60 Mbit a
 * second the first sound can be 10 MB in, past ffmpeg's 5.
 */
export const READ = ["-probesize", "200M", "-analyzeduration", "20M", "-f", "mpegts"];

/** What lets ffmpeg open `input`: a file's path, or one of `partsOf`'s. */
export const from = (input: string) => [
  "-protocol_whitelist",
  input.startsWith("subfile,") ? "subfile,file" : "file",
];

export type Parts = {
  /** What ffmpeg is to open for each recording, in order. */
  inputs: string[];
  /** How many sound tracks the first has. */
  sounds: number;
};

type Stream = {
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
};

/** `ffprobe`'s answer about `input`, or nothing in it if it can't be read. */
export async function probe(
  input: string,
  asking: string[],
): Promise<{ streams: Stream[]; packets: { codec_type: string; flags?: string }[] }> {
  const proc = spawn(
    ["ffprobe", "-v", "error", ...from(input), ...READ, ...asking, "-of", "json", input],
    { stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return { streams: [], packets: [] };
  const { streams = [], packets = [] } = JSON.parse(out);
  return { streams, packets };
}

/** By the file as it was. */
const known = new Map<string, Parts | undefined>();

/**
 * The recordings `path`, an MPEG-TS, is made of, when ffmpeg would leave some out and their copies
 * can be joined: each has the same kind of picture and of sound. Nothing otherwise.
 */
export async function partsOf(path: string): Promise<Parts | undefined> {
  const joins = (await clockOf(path)).unused?.joins;
  const file = statSync(path, { throwIfNoEntry: false });
  if (!joins?.length || !file) return undefined;
  const key = JSON.stringify([path, file.size, file.mtimeMs]);
  if (known.has(key)) return known.get(key);
  const edges = [0, ...joins, file.size];
  const inputs = joins.concat(file.size).map((end, n) => {
    return `subfile,,start,${edges[n]},end,${end},,:${path}`;
  });
  const kinds = new Set<string>();
  let sounds = 0;
  for (const [n, input] of inputs.entries()) {
    const { streams } = await probe(input, [
      "-show_entries",
      "stream=codec_type,codec_name,width,height,sample_rate,channels",
    ]);
    const picture = streams.find((s) => s.codec_type === "video");
    const sound = streams.find((s) => s.codec_type === "audio");
    kinds.add(
      JSON.stringify([
        ...[picture?.codec_name, picture?.width, picture?.height],
        ...[sound?.codec_name, sound?.sample_rate, sound?.channels],
      ]),
    );
    if (n === 0) sounds = streams.filter((s) => s.codec_type === "audio").length;
  }
  // A cancelled call's probes say nothing, and that isn't the file's answer.
  callSignal()?.throwIfAborted();
  const parts = kinds.size === 1 ? { inputs, sounds } : undefined;
  known.set(key, parts);
  return parts;
}
