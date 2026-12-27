import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  read,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";

/**
 * A file's bytes from its start, 1 MB at a time: renders are too big to read whole. Each chunk
 * is gone at the next. One that's open already, given by its descriptor, stays open.
 */
export function* chunks(file: string | number): Generator<Buffer, void> {
  const fd = typeof file === "number" ? file : openSync(file, "r");
  let at = 0;
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      let n = 0;
      let got = 0;
      do {
        got = readSync(fd, buffer, n, buffer.length - n, at);
        n += got;
        at += got;
      } while (got && n < buffer.length);
      if (!n) return;
      yield buffer.subarray(0, n);
    }
  } finally {
    if (typeof file !== "number") closeSync(fd);
  }
}

/** From this many bytes, what a file's bytes said is remembered: reading it again would hold up the server (#1077). */
export const BIG = 1 << 20;

/** What was read of big files: whether two are alike, and hashes, by their `stamp`s. */
const facts = new Map<string, boolean | string>();
function remember(key: string, fact: boolean | string): void {
  if (facts.size >= 1000) facts.clear();
  facts.set(key, fact);
}

/**
 * What tells a big file from any other, and from itself once it's written to: its ids, size and
 * time. None for a small one, or where every file's id is 0.
 */
export const stamp = (s: BigIntStats): string | undefined =>
  s.ino && s.size >= BIG ? [s.dev, s.ino, s.size, s.mtimeNs].join(":") : undefined;
export const stampOf = (fd: number) => stamp(fstatSync(fd, { bigint: true }));

const pair = (a?: string, b?: string) => (a && b ? [a, b].sort().join("|") : undefined);

/** Remembers that the open files `a` and `b` hold the same bytes, `a` having been `was` before it was read. */
export function areAlike(a: number, b: number, was: string | undefined): void {
  const key = pair(stampOf(a), stampOf(b));
  if (key && stampOf(a) === was) remember(key, true);
}

/**
 * Whether `a` and `b` are one file on disk, however each is spelled, without reading it. The ids
 * are read as bigints, since two of Windows' can round to one number. An id of 0, which some
 * network drives give every file, says nothing: then their real paths are compared, which macOS
 * and Windows give back spelled as the disk has them.
 */
export function oneFile(a: string, b: string, stat = lstatSync): boolean {
  const how = { bigint: true, throwIfNoEntry: false } as const;
  const x = stat(a, how);
  const y = stat(b, how);
  if (!x || !y) return false;
  if (x.ino && y.ino) return x.dev === y.dev && x.ino === y.ino;
  return realpathSync.native(a) === realpathSync.native(b);
}

/**
 * Whether `a`, a path or an open file, and `b` hold the same bytes: one file, or two alike. The
 * ids are read as bigints, since two of Windows' can round to one number, and an id of 0, which
 * some network drives give every file, says nothing.
 */
export function same(a: string | number, b: string, stat = statSync): boolean {
  const how = { bigint: true, throwIfNoEntry: false } as const;
  const x = typeof a === "number" ? fstatSync(a, { bigint: true }) : stat(a, how);
  const y = stat(b, how);
  if (!x?.isFile() || !y?.isFile()) return false;
  if (x.ino && x.dev === y.dev && x.ino === y.ino) return true;
  if (x.size !== y.size) return false;
  const known = facts.get(pair(stamp(x), stamp(y)) ?? "");
  if (typeof known === "boolean") return known;
  const other = chunks(b);
  try {
    for (const chunk of chunks(a)) {
      if (!other.next().value?.equals(chunk)) return false;
    }
    return true;
  } finally {
    other.return();
  }
}

const readLater = (fd: number, into: Buffer, from: number, at: number) =>
  new Promise<number>((done, fail) =>
    read(fd, into, from, into.length - from, at, (error, n) => (error ? fail(error) : done(n))),
  );

/** `chunks` of an open file, letting other work run between them. */
export async function* chunksLater(fd: number): AsyncGenerator<Buffer, void> {
  const buffer = Buffer.allocUnsafe(1 << 20);
  for (let at = 0; ; ) {
    let n = 0;
    let got = 0;
    do {
      got = await readLater(fd, buffer, n, at);
      n += got;
      at += got;
    } while (got && n < buffer.length);
    if (!n) return;
    yield buffer.subarray(0, n);
  }
}

/** `same` of an open file and the one at `b`, letting other work run meanwhile. A big one's answer is remembered. */
export async function sameLater(a: number, b: string): Promise<boolean> {
  const fd = openSync(b, "r");
  const other = chunksLater(fd);
  try {
    const [x, y] = [fstatSync(a, { bigint: true }), fstatSync(fd, { bigint: true })];
    if (!y.isFile() || x.size !== y.size) return false;
    const key = pair(stamp(x), stamp(y));
    if (!key || stamp(x) === stamp(y)) return same(a, b);
    const known = facts.get(key);
    if (typeof known === "boolean") return known;
    let alike = true;
    for await (const chunk of chunksLater(a)) {
      alike = !!(await other.next()).value?.equals(chunk);
      if (!alike) break;
    }
    // Written to meanwhile, it says nothing.
    if (pair(stampOf(a), stampOf(fd)) === key) remember(key, alike);
    return alike;
  } finally {
    await other.return();
    closeSync(fd);
  }
}

/** 8 hex of the hash of an open file's bytes. */
export function hashOf(fd: number): string {
  const known = facts.get(stampOf(fd) ?? "");
  if (typeof known === "string") return known;
  const hash = createHash("sha256");
  for (const chunk of chunks(fd)) hash.update(chunk);
  return hash.digest("hex").slice(0, 8);
}

/** `hashOf`, letting other work run meanwhile. A big file's is remembered. */
export async function hashLater(fd: number): Promise<string> {
  const was = stampOf(fd);
  if (!was || facts.has(was)) return hashOf(fd);
  const hash = createHash("sha256");
  for await (const chunk of chunksLater(fd)) hash.update(chunk);
  const hex = hash.digest("hex").slice(0, 8);
  if (stampOf(fd) === was) remember(was, hex);
  return hex;
}
