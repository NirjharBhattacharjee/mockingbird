import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { same } from "../src/bytes.ts";

test("two files whose Windows ids round to one number, or are 0, are told apart by their bytes (#1070)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-bytes-"));
  try {
    const [a, b, c] = ["a", "b", "c"].map((n) => join(dir, n)) as [string, string, string];
    writeFileSync(a, "the thread's");
    writeFileSync(b, "the project ");
    writeFileSync(c, "the thread's");
    // `ino` as Node gives it: exact only when it's asked for as a bigint.
    const giving = (ids: Record<string, bigint>) =>
      ((path: string, o?: { bigint?: boolean }) =>
        Object.assign(statSync(path, { bigint: !!o?.bigint }) as object, {
          ino: o?.bigint ? ids[path] : Number(ids[path]),
        })) as unknown as typeof statSync;
    const [one, next] = [(40n << 48n) | 123456n, (40n << 48n) | 123457n];
    expect(Number(one)).toBe(Number(next));
    expect(same(a, b, giving({ [a]: one, [b]: next }))).toBe(false);
    expect(same(a, b, giving({ [a]: 0n, [b]: 0n }))).toBe(false);
    expect(same(a, c, giving({ [a]: one, [c]: next }))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
