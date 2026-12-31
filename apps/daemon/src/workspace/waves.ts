import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onClock, soundInput, TRACK } from "@mockingbird/audio";
import { spawn } from "@mockingbird/motion/children";
import { kindOf, WAVE_RATE, type Wave } from "@mockingbird/wire";
import { seekable, startsAgain } from "../inspect/stream.ts";
import { trimSoon } from "../install/cache.ts";
import { turns } from "./in-turn.ts";

/**
 * How loud a file is all along, for the page to draw its sound (`Wave`). Read once and kept on
 * disk, as its stills are.
 */

/** Their own turns, not the stills': a picture never waits for a long recording to be heard. */
const turn = turns(2);

/** The most the waves folder holds, in bytes: an hour's is 360 kB. */
const LIMIT = 50 * 1024 * 1024;

/** In every wave's key: how it's made. A change to that has to change it. */
const MADE = `root-u8,${WAVE_RATE},1`;

/** Samples a second it's heard at, as the words are: above half of this there's next to no loudness. */
const RATE = 16_000;

/** The longest file heard, in seconds: a broken one can claim a gap of years, filled with silence. */
const LONGEST = 24 * 3600;

/** The readers of video and of sound: never hls, concat or dash, which would send ffmpeg to whatever they name. */
const ONLY = [
  ...["-protocol_whitelist", "file", "-format_whitelist"],
  "mov,matroska,avi,mpegts,mpeg,flv,asf,mxf,wav,w64,mp3,aac,ac3,eac3,flac,ogg,aiff,caf,amr",
];

/** Whether a file can have a sound of its own, by its name: footage, a sound, or one with an ending nobody listed. */
export const canSound = (name: string) =>
  !["pictures", "fonts"].includes(kindOf(name) ?? "") && !/\.(bmp|tif|apng)$/i.test(name);

/** Turns 16-bit mono sound, given in pieces of any size, into a `Wave`. */
export function peaks(rate = RATE) {
  const each = rate / WAVE_RATE;
  const wave: number[] = [];
  let [most, count] = [0, 0];
  /** The first byte of a sample cut in two by the end of a piece. */
  let half: number | undefined;
  const add = (low: number, high: number) => {
    most = Math.max(most, Math.abs(((high << 24) >> 16) | low));
    if (++count === each) close();
  };
  const close = () => {
    wave.push(Math.round(Math.sqrt(most / 32768) * 255));
    most = count = 0;
  };
  return {
    add(piece: Uint8Array) {
      let i = 0;
      if (half !== undefined && piece.length) {
        add(half, piece[i++] as number);
        half = undefined;
      }
      for (; i + 1 < piece.length; i += 2) add(piece[i] as number, piece[i + 1] as number);
      if (i < piece.length) half = piece[i];
    },
    end(): Wave {
      if (count) close();
      return Uint8Array.from(wave);
    },
  };
}

/** Whether `file` has sound, or undefined when it can't be read. */
async function sounds(file: string): Promise<boolean | undefined> {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", ...ONLY, "-select_streams", TRACK],
      ...["-show_entries", "stream=codec_type", "-of", "csv=p=0", file],
    ],
    { stdin: "ignore", stderr: "ignore" },
  );
  const out = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? out.trim() !== "" : undefined;
}

/**
 * The wave of `real`, heard as the words and the render hear it: its first track, on the file's own
 * clock. Held a bucket at a time, never as sound. Undefined when it can't be read.
 */
async function hear(home: string, real: string): Promise<Wave | undefined> {
  // A stream whose clock starts again is cut by its copy's times (#1170).
  const read = (await startsAgain(real)) ? await seekable(real, home).catch(() => "") : real;
  // Before `soundInput`, which has no list of readers of its own.
  const any = read ? await sounds(read) : undefined;
  if (!any) return any === false ? new Uint8Array() : undefined;
  const { input, cut, after } = await soundInput(read);
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", ...ONLY, ...input, "-map", `0:${TRACK}`],
      "-af",
      `${cut}aresample=${RATE},aformat=sample_fmts=s16:channel_layouts=mono,${onClock()}`,
      ...["-t", String(LONGEST), "-f", "s16le", "-ac", "1", "-ar", String(RATE), "-"],
      ...after,
    ],
    // Its sound goes to a pipe only the engine reads, so without the engine it ends too.
    { stdin: "ignore", stderr: "ignore" },
  );
  const wave = peaks();
  for await (const piece of proc.stdout) wave.add(piece);
  return (await proc.exited) === 0 ? wave.end() : undefined;
}

/** Waves being made now, so two asks for one file run ffmpeg once. */
const making = new Map<string, Promise<string | undefined>>();

/**
 * The file with the wave of `real` (a file's real path), under `<home>/cache/waves/`, empty for one
 * with no sound. Undefined when ffmpeg isn't installed or can't read it, or when the file changed
 * while it was being read, as one still being copied in does.
 */
export function waveFile(home: string, real: string): Promise<string | undefined> {
  const { size, mtimeMs } = statSync(real);
  const key = createHash("sha256").update(JSON.stringify([real, size, mtimeMs, MADE]));
  const folder = join(home, "cache", "waves");
  const file = join(folder, `${key.digest("hex")}.wave`);
  if (existsSync(file)) return Promise.resolve(file);
  const known = making.get(file);
  if (known !== undefined) return known;
  const made = turn(async () => {
    if (!Bun.which("ffmpeg") || !Bun.which("ffprobe")) return;
    const wave = await hear(home, real);
    const now = statSync(real, { throwIfNoEntry: false });
    if (!wave || now?.size !== size || now.mtimeMs !== mtimeMs) return;
    mkdirSync(folder, { recursive: true });
    // Written beside and moved in whole, so a reader never gets half a wave.
    const part = `${file}.${process.pid}.part`;
    try {
      writeFileSync(part, wave);
      renameSync(part, file);
    } finally {
      rmSync(part, { force: true });
    }
    trimSoon(folder, LIMIT);
    return file;
  }).finally(() => making.delete(file));
  making.set(file, made);
  return made;
}
