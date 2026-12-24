import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, statSync } from "node:fs";

/** A file's bytes, 1 MB at a time: renders are too big to read whole. Each chunk is gone at the next. */
function* chunks(path: string): Generator<Buffer, void> {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      let n = 0;
      let got = 0;
      do {
        got = readSync(fd, buffer, n, buffer.length - n, null);
        n += got;
      } while (got && n < buffer.length);
      if (!n) return;
      yield buffer.subarray(0, n);
    }
  } finally {
    closeSync(fd);
  }
}

/** Whether `a` and `b` hold the same bytes: one file, or two alike. */
export function same(a: string, b: string): boolean {
  const x = statSync(a, { throwIfNoEntry: false });
  const y = statSync(b, { throwIfNoEntry: false });
  if (!x?.isFile() || !y?.isFile()) return false;
  if (x.dev === y.dev && x.ino === y.ino) return true;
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

/** 8 hex of the hash of a file's bytes. */
export function hashOf(path: string): string {
  const hash = createHash("sha256");
  for (const chunk of chunks(path)) hash.update(chunk);
  return hash.digest("hex").slice(0, 8);
}
