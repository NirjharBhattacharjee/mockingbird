import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bakeInto, gradeLut, settle } from "../src/bake.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";

const failing = (code: string) => () => {
  throw Object.assign(new Error(code), { code });
};

test("a bake that lost the race to the same file drops its own (#620)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-settle-"));
  try {
    const [part, file] = [join(dir, "a.part"), join(dir, "a.cube")];
    writeFileSync(file, "x");
    for (const code of ["EPERM", "EEXIST"]) {
      writeFileSync(part, "x");
      settle(part, file, failing(code));
      expect(existsSync(part)).toBe(false);
      expect(existsSync(file)).toBe(true);
    }
    // Any other failure, or EPERM with nothing there, is a real one.
    writeFileSync(part, "x");
    expect(() => settle(part, file, failing("ENOSPC"))).toThrow("ENOSPC");
    rmSync(file);
    expect(() => settle(part, file, failing("EPERM"))).toThrow("EPERM");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("LUTs bake into the engine's cache, and one found again is marked used (#620)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-grades-"));
  const grades = join(dir, "cache", "grades");
  try {
    bakeInto(grades);
    const g = { ...GRADE_DEFAULTS, exposure: 0.37 } as Grade;
    const file = gradeLut(g);
    expect(file.startsWith(grades)).toBe(true);
    utimesSync(file, new Date(0), new Date(0));
    expect(gradeLut(g)).toBe(file);
    expect(Date.now() - statSync(file).mtimeMs).toBeLessThan(60_000);
  } finally {
    bakeInto(tmpdir());
    rmSync(dir, { recursive: true, force: true });
  }
});
