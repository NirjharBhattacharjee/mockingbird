import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onClock, soundInput, TRACK } from "@mockingbird/audio";
import { alsoMoving, spawn } from "@mockingbird/motion/children";
import { kindOf, WAVE_RATE, type Wave } from "@mockingbird/wire";
import { seekable, startsAgain } from "../inspect/stream.ts";
import { GRACE, hit, trimSoon } from "../install/cache.ts";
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

/**
 * Turns 16-bit sound, given in pieces of any size, into a `Wave`. `rate` counts every channel's
 * samples: the loudest of them is what's kept, so a voice on one side only, or on two that would
 * cancel out if they were mixed, is as loud as it's heard.
 */
export function peaks(rate = RATE) {
  const each = rate / WAVE_RATE;
  let wave = new Uint8Array(4096);
  let length = 0;
  let [most, count] = [0, 0];
  /** The first byte of a sample cut in two by the end of a piece. */
  let half: number | undefined;
  const add = (low: number, high: number) => {
    most = Math.max(most, Math.abs(((high << 24) >> 16) | low));
    if (++count === each) close();
  };
  const close = () => {
    if (length === wave.length) {
      const longer = new Uint8Array(length * 2);
      longer.set(wave);
      wave = longer;
    }
    wave[length++] = Math.round(Math.sqrt(most / 32768) * 255);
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
      return wave.subarray(0, length);
    },
  };
}

/**
 * `read`, or `proc`'s own error once it's ended for standing still: one stuck on a dead drive can
 * leave its pipe open for good, and the turn it has would never be given back.
 */
export const unstuck = <T>(proc: Pick<Bun.Subprocess, "exited">, read: Promise<T>): Promise<T> =>
  Promise.race([read, proc.exited.then(() => read)]);

/**
 * How many channels `file`'s sound has, 0 with none, and where they are when it says. Undefined when
 * it can't be read.
 */
async function channels(file: string): Promise<{ sides: number; layout?: string } | undefined> {
  const proc = spawn(
    [
      ...["ffprobe", "-v", "error", ...ONLY, "-select_streams", TRACK],
      ...["-show_entries", "stream=channels,channel_layout", "-of", "csv=p=0", file],
    ],
    { stdin: "ignore", stderr: "ignore" },
  );
  const out = await unstuck(proc, new Response(proc.stdout).text());
  if ((await proc.exited) !== 0) return;
  if (!out.trim()) return { sides: 0 };
  // An MPEG-TS says it twice: in its program, and by itself.
  const [count, layout = ""] = (out.trim().split(/\r?\n/, 1)[0] ?? "").split(",");
  const sides = Math.min(Math.max(Number(count) || 1, 1), 8);
  // "quad" or "7.1(wide-side)", not "unknown" or one spelled out in words.
  const named = sides === Number(count) && layout !== "unknown" && /^[\w.()-]+$/.test(layout);
  return named ? { sides, layout } : { sides };
}

/**
 * The wave of `real`, heard as the words and the render hear it: its first track, on the file's own
 * clock. Held a bucket at a time, never as sound. Undefined when it can't be read.
 */
async function hear(home: string, real: string): Promise<Wave | undefined> {
  // A stream whose clock starts again is cut by its copy's times (#1170).
  const read = (await startsAgain(real)) ? await seekable(real, home).catch(() => "") : real;
  const heard = read ? await channels(read) : undefined;
  if (!heard?.sides) return heard && new Uint8Array();
  const { sides, layout } = heard;
  const { input, cut, after } = await soundInput(read, { only: ONLY });
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", ...ONLY, ...input, "-map", `0:${TRACK}`],
      "-af",
      // Held to its own layout: by the count alone, four would be mixed into ffmpeg's usual four.
      `${cut}aresample=${RATE},aformat=sample_fmts=s16${layout ? `:channel_layouts=${layout}` : ""},${onClock()}`,
      ...["-t", String(LONGEST), "-f", "s16le", ...(layout ? [] : ["-ac", String(sides)])],
      ...["-ar", String(RATE), "-"],
      ...after,
    ],
    // Its sound goes to a pipe only the engine reads, so without the engine it ends too.
    { stdin: "ignore", stderr: "ignore" },
  );
  const wave = peaks(RATE * sides);
  let bytes = 0;
  // Its output is a pipe, so how much came through it is what shows it's moving.
  alsoMoving(proc, () => bytes);
  const listen = async () => {
    for await (const piece of proc.stdout) {
      bytes += piece.length;
      wave.add(piece);
    }
  };
  await unstuck(proc, listen());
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
  if (hit(file)) return Promise.resolve(file);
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
    } catch (error) {
      // Windows won't replace a file that's open: another engine made the same wave first.
      if (!existsSync(file)) throw error;
    } finally {
      rmSync(part, { force: true });
    }
    trimSoon(folder, LIMIT, Date.now(), GRACE);
    return file;
  }).finally(() => making.delete(file));
  making.set(file, made);
  return made;
}
