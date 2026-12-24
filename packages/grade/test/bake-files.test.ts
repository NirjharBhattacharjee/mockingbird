import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BAKED_MAX,
  bakeInto,
  bakeSoon,
  cube,
  gradeLut,
  gradeLutSoon,
  settle,
} from "../src/bake.ts";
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

test("a fine LUT bakes with other work let in as it goes, once for two who ask (#894)", async () => {
  const g = { ...GRADE_DEFAULTS, hueSat: "0/0.5 0.4/0.9" } as Grade;
  let turns = 0;
  const other = setInterval(() => turns++, 0);
  const [a, b] = await Promise.all([bakeSoon(g), bakeSoon(g)]);
  clearInterval(other);
  // Baked in one go it's 0: a timer can't fire until the bake is done.
  expect(turns).toBeGreaterThan(5);
  expect(b).toBe(a);
  expect(a.text === cube(g, undefined, 65)).toBe(true);
});

test("only the last few LUTs stay in memory (#891)", async () => {
  const step = (i: number) => bakeSoon({ ...GRADE_DEFAULTS, exposure: i / 100 } as Grade);
  const first = await step(1);
  expect(await step(1)).toBe(first);
  for (let i = 2; i <= BAKED_MAX + 1; i++) await step(i);
  const again = await step(1);
  expect(again).not.toBe(first);
  expect(again.name).toBe(first.name);
});

test("a kept LUT that's gone since is baked again with other work let in (#894)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-gone-"));
  bakeInto(dir);
  try {
    const g = { ...GRADE_DEFAULTS, hueSat: "0/0.5 0.4/0.8" } as Grade;
    const file = await gradeLutSoon(g);
    rmSync(file);
    for (let i = 0; i < BAKED_MAX; i++)
      await bakeSoon({ ...GRADE_DEFAULTS, exposure: 1 + i / 100 } as Grade);
    let turns = 0;
    const other = setInterval(() => turns++, 0);
    expect(await gradeLutSoon(g)).toBe(file);
    clearInterval(other);
    expect(existsSync(file)).toBe(true);
    expect(turns).toBeGreaterThan(5);
  } finally {
    bakeInto(tmpdir());
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000); // it bakes more LUTs than are kept in memory
