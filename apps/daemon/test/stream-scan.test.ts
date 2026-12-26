import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { startsAgain } from "../src/inspect/stream.ts";
import { restarted } from "./ts-packets.ts";

/** Reading an MPEG-TS for its clock (#1233): a read that fails, and one that's cancelled. */

let dir = "";
let handle: FileHandle;
let reads: ReturnType<typeof spyOn<FileHandle, "read">>;

/** One of 28 MB, so seven reads or more. */
const make = (name: string) => {
  const file = join(dir, name);
  writeFileSync(file, restarted(28));
  return file;
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mb-scan-"));
  handle = await open(make("any.ts"));
  reads = spyOn(Object.getPrototypeOf(handle) as FileHandle, "read");
});
afterEach(() => {
  reads.mockClear();
});
afterAll(async () => {
  reads.mockRestore();
  await handle.close();
  rmSync(dir, { recursive: true, force: true });
});

const broken = () =>
  reads.mockImplementationOnce(() =>
    Promise.reject(Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" })),
  );

test("a file that couldn't be read is said to be, and is read again the next time", async () => {
  const file = make("drive.ts");
  broken();
  await expect(startsAgain(file)).rejects.toThrow(/drive\.ts couldn't be read to its end \(EIO/);
  expect(await startsAgain(file)).toBe(true);
  const { length } = reads.mock.calls;
  expect(length).toBeGreaterThan(5);
  expect(await startsAgain(file)).toBe(true);
  expect(reads.mock.calls).toHaveLength(length);
});

test("one that isn't there has an ordinary clock, for whoever opens it to say so", async () => {
  expect(await startsAgain(join(dir, "none.ts"))).toBe(false);
});

test("cancelling every call that waits for a file stops the reading, and a later one starts it afresh", async () => {
  const file = make("cancelled.ts");
  const stop = new AbortController();
  const both = cancellable(stop.signal, () =>
    Promise.allSettled([startsAgain(file), startsAgain(file)]),
  );
  stop.abort(new Error("stopped"));
  expect((await both).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  await Bun.sleep(300);
  expect(reads.mock.calls.length).toBeLessThan(3);
  expect(await startsAgain(file)).toBe(true);
});

test("cancelling one call leaves another that waits for the same file its answer", async () => {
  const file = make("shared.ts");
  const stop = new AbortController();
  const one = cancellable(stop.signal, () => startsAgain(file)).catch((e: Error) => e.message);
  const other = cancellable(new AbortController().signal, () => startsAgain(file));
  stop.abort(new Error("stopped"));
  expect(await one).toBe("stopped");
  expect(await other).toBe(true);
});
