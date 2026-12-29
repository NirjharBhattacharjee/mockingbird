/**
 * What `see` measured of a stretch of footage, kept in memory for as long as
 * the engine runs: asked for again, by another call or another tool, it isn't
 * decoded again.
 */
import { statSync } from "node:fs";
import { callSignal } from "@mockingbird/motion/children";
import { inBatches } from "../../render/batch.ts";
import { faceless, type Progress, seeAll } from "../grade.ts";
import type { Seen, Shot } from "../see.ts";

/** The newest shots kept. One is about 200 kB. */
const MOST = 120;
/** Each one read, or being read now: the shot, or why it can't be read. */
const reads = new Map<string, Promise<Seen | string>>();

/** Puts `value` in `map` as its newest, and lets go of the oldest past `most`. */
export function keep<T>(map: Map<string, T>, key: string, value: T, most = MOST) {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value as string);
}

/** A file as it is now: its path, size and time of change. Nothing for one that isn't there. */
export function fileNow(path: string): unknown[] | undefined {
  const s = statSync(path, { throwIfNoEntry: false });
  return s && [path, s.size, s.mtimeMs];
}

/** What a read depends on. The grade isn't in it, but for its `input`, which says how the file is decoded. */
function keyOf({ path, from, to, crop, base, follow }: Shot, faces: boolean): string | undefined {
  const file = fileNow(path);
  if (!file) return;
  return JSON.stringify([...file, from, to, crop, base.input, !!follow, faces]);
}

/** Reads one shot, or says why it can't be. */
async function read(shot: Shot): Promise<Seen | string> {
  let why = "it has no picture";
  const [seen] = await seeAll([shot], (_, said) => {
    why = said;
  });
  return seen ?? why;
}

async function once(shot: Shot, faces: boolean): Promise<Seen | string> {
  const key = keyOf(shot, faces);
  if (!key) return read(shot);
  for (;;) {
    const had = reads.get(key);
    const reading = had ?? read(shot);
    keep(reads, key, reading);
    const drop = () => reads.get(key) === reading && reads.delete(key);
    try {
      const seen = await reading;
      if (typeof seen === "string") drop();
      return seen;
    } catch (error) {
      drop();
      callSignal()?.throwIfAborted();
      // The call that was reading it was stopped, and this one wasn't: it reads it itself.
      if (!had) throw error;
    }
  }
}

/** `seeAll`, with each shot read once: what's the shot's own, its grade among it, is always as given. */
export async function seeOnce(
  shots: Shot[],
  lost: (id: string, why: string) => void,
  progress?: Progress,
): Promise<Seen[]> {
  // A read made without the face model isn't what one made with it is.
  const faces = !("face_model" in (await faceless()));
  const seen: (Seen | undefined)[] = [];
  let done = 0;
  await inBatches(shots, 3, async (shot, i) => {
    const got = await once(shot, faces);
    if (typeof got === "string") lost(shot.id, got);
    else seen[i] = { ...got, ...shot };
    progress?.(++done, shots.length, `Read ${shot.id}`);
  });
  return seen.filter((s): s is Seen => !!s);
}
