import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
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

/** 8 hex of the hash of a file's bytes, by its path or an open file. */
export function hashOf(path: string | number): string {
  const hash = createHash("sha256");
  for (const chunk of chunks(path)) hash.update(chunk);
  return hash.digest("hex").slice(0, 8);
}
