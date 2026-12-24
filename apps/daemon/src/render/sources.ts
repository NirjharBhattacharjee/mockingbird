import { probe } from "../inspect/probe.ts";
import { seekable } from "../inspect/stream.ts";
import type { Clip } from "./types.ts";

/** The files `clips` are cut from, `path` first, each once. */
export const sourcesOf = (path: string, clips: Clip[]) => [
  ...new Set([path, ...clips.map((c) => c.path ?? path)]),
];

/**
 * The file each of `files` is read from, an MPEG-TS's copy or itself (#900),
 * and what each is, by either name. Copies are made one at a time: each checks
 * that the disk has room for it.
 */
export async function readSources(files: string[]) {
  const copies = new Map<string, string>();
  for (const f of files) copies.set(f, await seekable(f));
  const probes = new Map<string, Awaited<ReturnType<typeof probe>>>();
  await Promise.all(
    [...copies].map(async ([f, copy]) => {
      const p = await probe(copy);
      probes.set(f, p).set(copy, p);
    }),
  );
  return { copies, probes };
}
