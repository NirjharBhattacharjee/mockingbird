import { statSync } from "node:fs";
import { open } from "node:fs/promises";
import { callSignal } from "@mockingbird/motion/children";

/** What the times in an MPEG-TS's packets say about its clock, read from the file itself (#1170, #1231). */
export type Clock = {
  /** Whether ffmpeg reads the file at the wrong times: its clock starts again partway, or has a long gap. */
  again: boolean;
  /** The step forward, in seconds, over which ffmpeg is to take a time for a new start, not time that passed. */
  limit: number;
  /**
   * Set when no limit suits the whole file, so its copy can have nothing for a while though the
   * recording goes on (`gapsOf`): the steps forward of each kind that are time that passed.
   */
  passed?: { picture: Passed[]; sound: Passed[] };
  /**
   * Recordings joined on with other track numbers, which ffmpeg leaves out: how long, from which
   * byte, and the byte each one that follows another starts at (#1271).
   */
  unused?: { what: "picture" | "sound"; seconds: number; byte: number; joins: number[] };
};

/**
 * A step forward that's time that passed. It's from the start of one piece of sound to the start of
 * the next, and a piece can hold many frames, so up to `piece` seconds of it were played.
 */
export type Passed = { seconds: number; piece: number };

/** ffmpeg's own limit. */
const LIMIT = 10;
/**
 * A step forward longer than this is another recording with a later clock, and a shorter one is
 * time that passed. A guess: nothing in the file says which it is.
 */
const PASSED = 60;
/** No piece of sound is longer than this: ffmpeg's are 0.7 s at most. */
const PIECE = 1;
/** A step back smaller than this is only times out of order, as ffmpeg has it. */
const BACK = 0.1;
/** Shorter than this, a gap or a recording left out isn't worth a word. */
export const SAID = 0.5;
const STEPS = 10_000;
/** More changes of track than this are tracks that play together, not recordings joined. */
const TURNS = 50;
/** An MPEG-TS's times are 33 bits at 90 kHz: past 26.5 hours they go on from 0, which is no new start. */
const AROUND = 2 ** 33 / 90_000;

type Track = {
  picture: boolean;
  /** Whether it can say nothing for a while: a subtitle, as far as is known. */
  sparse: boolean;
  last: number;
  /** How long it has played, new starts aside. */
  played: number;
  /** Its longest step forward, and its longest that isn't over `PASSED`. */
  longest: number;
  on: number;
  /** Its steps back, and its steps forward over `SAID` that aren't over `PASSED`: the first `STEPS` of each. */
  back: number[];
  passed: Passed[];
  /** How long its last piece of sound was. A picture has a time of its own, so 0. */
  piece: number;
  /** The byte its recording starts at, and those it took over from another of its kind at. */
  byte: number;
  turns: number[];
  /** How many times it gave, and how many the first track of its kind had given at its own first and last. */
  times: number;
  since: number;
  until: number;
  /** For the first picture and the first sound: how far its first time is from the other's stored next to it. */
  apart: number;
};

/** The clock of each file read so far, or being read, as it was then: `waiting` calls want it, and `stop` ends the reading. */
const read = new Map<string, { clock: Promise<Clock>; waiting: number; stop: AbortController }>();

/**
 * The clock of the MPEG-TS at `path`. The whole file is read for it, once, and here, so it starts
 * no process. Calls that want it at the same time share the reading: a cancelled one stops waiting,
 * and the reading ends with the last of them. One that fails is tried again by the next call
 * (#1233). A file that isn't there has an ordinary clock, and whoever opens it says it's gone.
 */
export async function clockOf(path: string): Promise<Clock> {
  const signal = callSignal();
  signal?.throwIfAborted();
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile()) return { again: false, limit: LIMIT };
  const key = JSON.stringify([path, file.size, file.mtimeMs]);
  let reading = read.get(key);
  if (!reading) {
    const stop = new AbortController();
    reading = { clock: tracksIn(path, stop.signal).then(clockFrom), waiting: 0, stop };
    read.set(key, reading);
  }
  const mine = reading;
  const forget = () => {
    if (read.get(key) === mine) read.delete(key);
  };
  mine.waiting++;
  const cancelled = Promise.withResolvers<never>();
  const cancel = () => {
    if (--mine.waiting === 0) {
      forget();
      mine.stop.abort();
    }
    cancelled.reject(signal?.reason);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await Promise.race([mine.clock, cancelled.promise]);
  } catch (error) {
    if (signal?.aborted) throw error;
    forget();
    // The `code` stays: the library reads a file again after an error that has one.
    const { code, message } = error as NodeJS.ErrnoException;
    const said = `${path} couldn't be read to its end (${message}). Check the drive it's on and try again.`;
    throw Object.assign(new Error(said, { cause: error }), { code });
  } finally {
    signal?.removeEventListener("abort", cancel);
    if (!signal?.aborted) mine.waiting--;
  }
}

/**
 * What to make of a file's tracks. Where recordings are joined, the last sound of one is stored
 * after the first picture of the next. ffmpeg has moved its clock by then, so that sound is as far
 * ahead as the step back was. Under the limit it stays there, and the next recording goes after it:
 * a gap as long as the step (#1231). So the limit is just over the longest time that really passed.
 * ffmpeg holds a track's first time to it as well, against the last one of any track, so it's also
 * over how far apart picture and sound are stored: TV can have its sound a second or two from it.
 */
export function clockFrom(tracks: Track[]): Clock {
  const heard = tracks.some((t) => !t.sparse) ? tracks.filter((t) => !t.sparse) : tracks;
  const lead = heard.find((t) => t.picture) ?? heard[0];
  if (!lead) return { again: false, limit: LIMIT };
  // Sound that stops for minutes under a picture that goes on is no new recording.
  const later = lead.longest > PASSED;
  const passed = Math.max(...heard.map((t) => (later ? t.on : t.longest)));
  const again = later || passed > LIMIT || tracks.some((t) => t.back.length > 0);
  // Over ffmpeg's own limit they aren't stored apart: each has a clock of its own.
  const apart = tracks.map((t) => t.apart).filter((by) => by <= LIMIT);
  const limit = again ? Math.max(passed, ...apart) + 1 : LIMIT;
  // Those of a recording joined on too: its copy has them as the first one's has.
  const of = (picture: boolean) =>
    heard
      .filter((t) => t.picture === picture)
      .filter((t, n) => n === 0 || t.since === t.until)
      .flatMap((t) => t.passed);
  // One track alone has nothing stored late.
  const under = heard.length > 1 && heard.some((t) => t.back.some((s) => s > SAID && s < limit));
  const passes = under ? { passed: { picture: of(true), sound: of(false) } } : {};
  for (const what of ["picture", "sound"] as const) {
    const kind = heard.filter((t) => t.picture === (what === "picture"));
    const left = kind.slice(1).filter((t) => t.since === t.until && t.played > SAID);
    const seconds = left.reduce((sum, t) => sum + t.played, 0);
    if (left[0]) {
      const turns = kind.flatMap((t) => t.turns).sort((a, b) => a - b);
      const joins = turns.length > TURNS ? [] : [...new Set(turns)].filter((at) => at > 0);
      return { again, limit, ...passes, unused: { what, seconds, byte: left[0].byte, joins } };
    }
  }
  return { again, limit, ...passes };
}

/** The tracks of the MPEG-TS at `path`, in the order they start in. */
async function tracksIn(path: string, signal: AbortSignal): Promise<Track[]> {
  await using file = await open(path);
  const bytes = Buffer.allocUnsafe(4 << 20);
  const byte = (at: number) => bytes[at] as number;
  const tracks = new Map<number, Track>();
  const first: { picture?: Track; sound?: Track } = {};
  /** The one of them that began last, until the other's next time. */
  let begun: Track | undefined;
  /** The track of each kind that gave the last time. */
  const playing: { picture?: Track; sound?: Track } = {};
  /** Where `bytes` starts in the file, and the last list of programmes, which a recording starts with. */
  let start = 0;
  let list = 0;
  for (let kept = 0; ; ) {
    signal.throwIfAborted();
    const { bytesRead } = await file.read(bytes, kept, bytes.length - kept);
    if (!bytesRead) return [...tracks.values()];
    const end = kept + bytesRead;
    let at = 0;
    while (at + 192 < end) {
      const next = byte(at + 188) === 0x47 ? 188 : 192;
      if (byte(at) !== 0x47 || byte(at + next) !== 0x47) {
        // Where two recordings were joined, one can have stopped in the middle of a packet.
        at++;
        continue;
      }
      // Only a packet that starts a piece of picture or sound has a time.
      if (byte(at + 1) & 0x40) {
        const number = ((byte(at + 1) & 0x1f) << 8) | byte(at + 2);
        if (!number) list = start + at;
        const got = number ? timeIn(bytes.subarray(at, at + 188)) : undefined;
        if (got) {
          let track = tracks.get(number);
          if (track) step(track, got.time);
          else {
            track = {
              ...{
                picture: got.picture,
                sparse: got.sparse,
                last: got.time,
                byte: list,
                turns: [],
              },
              ...{
                played: 0,
                longest: 0,
                on: 0,
                back: [],
                passed: [],
                piece: 0,
                times: 0,
                since: 0,
                until: 0,
                apart: 0,
              },
            };
            tracks.set(number, track);
          }
          track.sparse &&= got.sparse;
          track.times++;
          if (!track.sparse) {
            const kind = got.picture ? "picture" : "sound";
            const other = first[kind === "picture" ? "sound" : "picture"];
            // One over `TURNS` says there were too many: no more are kept.
            if (playing[kind] && playing[kind] !== track && track.turns.length <= TURNS)
              track.turns.push(list);
            playing[kind] = track;
            first[kind] ??= track;
            if (other && first[kind] === track) {
              const by = Math.abs(between(other.last, got.time));
              if (track.times === 1) {
                track.apart = by;
                begun = track;
              } else if (begun === other) {
                // The nearer of the times on either side: a recording joined on can be the first with sound.
                other.apart = Math.min(other.apart, by);
                begun = undefined;
              }
            }
            track.until = first[kind].times;
            if (track.times === 1) track.since = track.until;
          }
        }
      }
      at += next;
    }
    bytes.copy(bytes, 0, at, end);
    kept = end - at;
    start += at;
  }
}

/** How many seconds `to` is after `from`, by a clock that goes round. */
const between = (from: number, to: number) => ((to - from + 1.5 * AROUND) % AROUND) - AROUND / 2;

/** Takes `track` on to `time`. */
function step(track: Track, time: number): void {
  const by = between(track.last, time);
  track.last = time;
  if (by < -BACK && track.back.length < STEPS) track.back.push(-by);
  track.longest = Math.max(track.longest, by);
  if (by > PASSED) return;
  const { piece } = track;
  // Sound at a low bitrate has pieces over `SAID` with nothing missing.
  if (by > Math.max(SAID, piece + SAID / 2) && track.passed.length < STEPS)
    track.passed.push({ seconds: by, piece });
  if (!track.picture && by > 0 && by <= PIECE) track.piece = by;
  track.on = Math.max(track.on, by);
  track.played += Math.max(0, by);
}

/**
 * The time in seconds a packet of an MPEG-TS gives, if it starts a piece of picture or sound:
 * when it's decoded, since pictures are stored out of order. Subtitles have the same number as
 * AC-3 and DTS sound, which are told by how they start.
 */
function timeIn(packet: Buffer): { time: number; picture: boolean; sparse: boolean } | undefined {
  const byte = (at: number) => packet[at] ?? 0;
  if (!(byte(3) & 0x10)) return undefined;
  const at = 4 + (byte(3) & 0x20 ? 1 + byte(4) : 0);
  const [kind, has] = [byte(at + 3), byte(at + 7)];
  if (byte(at) || byte(at + 1) || byte(at + 2) !== 1 || !(has & 0x80)) return undefined;
  if (!(kind === 0xbd || kind === 0xfd || (kind >= 0xc0 && kind < 0xf0))) return undefined;
  const t = at + (has & 0x40 ? 14 : 9);
  if (t + 5 > packet.length) return undefined;
  const high = ((byte(t) & 0x0e) << 14) | (byte(t + 1) << 7) | (byte(t + 2) >> 1);
  const low = (byte(t + 3) << 7) | (byte(t + 4) >> 1);
  const data = at + 9 + byte(at + 8);
  const opens = (byte(data) << 8) | byte(data + 1);
  const sparse = kind === 0xbd && opens !== 0x0b77 && opens !== 0x7ffe;
  return { time: (high * 2 ** 15 + low) / 90_000, picture: kind >= 0xe0 && kind < 0xf0, sparse };
}
