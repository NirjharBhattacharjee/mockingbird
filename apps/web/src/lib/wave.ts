import { type Bar, type Timeline, WAVE_RATE, type Wave } from "@mockingbird/wire";
import type { Transport } from "./transport";

/** Sound waves (`Bar.wave`): asking for them, and how tall each is drawn. */

/** The most a quiet recording is turned up: past this, a silent room would look like someone talking. */
const MOST_GAIN = 10;
/** How long a file is this loud, in buckets, before it counts as its level: a clap doesn't. */
const HELD = WAVE_RATE / 2;
/** Under 1, so talking at a distance can still be made out. */
const CURVE = 0.7;
/** The most a volume makes a sound taller. */
const MOST_VOLUME = 1.5;
/** At once. The server reads a long file for a while, and the browser has six connections for the whole page. */
const AT_ONCE = 2;
/** How long one that failed is left before it's asked for again, in ms. */
const REST = 30_000;

/** A file's wave, with how much it's turned up all along. One that failed has none, as a file with no sound. */
export type Heard = { address: string; wave: Wave; gain: number };

/** The most the waves kept take, in bytes: an hour of footage is 360 KB. */
const KEPT = 24 * 1024 * 1024;

type Asked = {
  coming: Promise<Heard>;
  /** Who it's for, until its turn comes: one nobody waits for any more is never fetched. */
  askers?: (AbortSignal | undefined)[];
  /** How long it is, once it's here. */
  bytes: number;
};
/** The one used longest ago first. */
const asked = new Map<string, Asked>();
const waiting: (() => void)[] = [];
let busy = 0;

/** Runs `ask` once fewer than AT_ONCE others are. */
async function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  if (busy < AT_ONCE) busy++;
  else await new Promise<void>((go) => waiting.push(go));
  try {
    return await ask();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busy--;
  }
}

/** Lets go of the waves used longest ago, past KEPT. A bar that shows one still has it. */
function trim() {
  let bytes = 0;
  for (const [address, one] of [...asked].reverse()) {
    bytes += one.bytes;
    if (one.bytes && bytes > KEPT) asked.delete(address);
  }
}

/**
 * The wave at `address` (`Bar.wave`), fetched once however many bars ask. It never throws, and one
 * that failed can be asked for again after REST. With every asker's `signal` aborted before its
 * turn comes, it isn't fetched: the thread that's opened next doesn't wait for the last one's.
 */
export function waveAt(
  t: Pick<Transport, "wave">,
  address: string,
  signal?: AbortSignal,
): Promise<Heard> {
  const had = asked.get(address);
  if (had) {
    had.askers?.push(signal);
    asked.delete(address);
    asked.set(address, had);
    return had.coming;
  }
  const none = { address, wave: new Uint8Array(), gain: 1 };
  const fetched = async (): Promise<Heard> => {
    if (one.askers?.every((s) => s?.aborted)) {
      asked.delete(address);
      return none;
    }
    one.askers = undefined;
    const wave = await t.wave(address);
    one.bytes = wave.length;
    trim();
    return { address, wave, gain: gainOf(wave) };
  };
  const one: Asked = { askers: [signal], bytes: 0, coming: Promise.resolve(none) };
  asked.set(address, one);
  one.coming = inTurn(fetched).catch(() => {
    setTimeout(() => asked.delete(address), REST);
    return none;
  });
  return one.coming;
}

/** The loudest sample a level stands for, 0 to 1: a wave holds its square root. */
const peak = (level: number) => (level / 255) ** 2;

/** How much a file is turned up, so a quiet recording is as easy to read as a loud one. */
export function gainOf(wave: Wave): number {
  const counts = new Uint32Array(256);
  for (const v of wave) (counts[v] as number)++;
  // A short sound has no half second to spare: a twentieth of it does.
  const held = Math.min(HELD, wave.length / 20);
  let level = 255;
  for (let n = counts[255] as number; level > 1 && n < held; n += counts[level] as number) level--;
  return Math.min(MOST_GAIN, 1 / peak(level));
}

/** What a bar sounds: `start` and `length` in the finished video, `from` in its file, which plays at `speed`. */
export type Stretch = { start: number; length: number; from: number; speed: number };

/** Where a bar is heard, cut to fit the video as its block is (`blocks`). */
export function stretchOf(
  bar: Bar,
  kind: "voice" | "sound",
  tl: Pick<Timeline, "length">,
): Stretch {
  const speed = kind === "voice" ? (bar.speed ?? 1) : 1;
  const at =
    (kind === "voice" && bar.heard) ||
    ({ ...bar, from: (kind === "voice" ? bar.from : bar.skip) ?? 0 } as const);
  const start = Math.max(0, at.start);
  const end = Math.min(tl.length, at.start + at.length);
  return {
    start,
    length: Math.max(0, end - start),
    from: at.from + (start - at.start) * speed,
    speed,
  };
}

/**
 * The loudest a file is between two times, 0 to 255, both in buckets. Between two buckets it's a
 * line from one to the other. A loop starts over at its end; anything else is silent past it.
 */
export function loudest(wave: Wave, from: number, to: number, loop = false): number {
  const n = wave.length;
  if (!n) return 0;
  const at = (i: number) => wave[loop ? ((i % n) + n) % n : i] ?? 0;
  if (to - from < 1) {
    const middle = (from + to) / 2 - 0.5;
    const i = Math.floor(middle);
    return at(i) + (at(i + 1) - at(i)) * (middle - i);
  }
  // An hour zoomed all the way out reads every bucket once, a millisecond or two, so there's no summary of them.
  const end = loop ? Math.ceil(to) : Math.min(n, Math.ceil(to));
  let most = 0;
  for (let i = Math.floor(from); i < end; i++) {
    const v = wave[loop ? i % n : i] as number;
    if (v > most) most = v;
  }
  return most;
}

/** How tall a level is drawn, 0 to 1, for a file turned up by `gain` and played at `volume`. Music set low still shows. */
export const tall = (level: number, gain: number, volume = 1) =>
  Math.min(1, (peak(level) * gain) ** CURVE * Math.min(MOST_VOLUME, Math.sqrt(volume)));
