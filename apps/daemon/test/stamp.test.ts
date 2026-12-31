import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOOKS } from "../src/guide.ts";
import { codeHash, ENGINE_CODE, stampFolder } from "../src/render/stamp.ts";

test("a changed or added engine file gives a new ENGINE stamp (#772)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-engine-"));
  try {
    const pkg = join(dir, "timeline", "src");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "compile.ts"), "export const FPS = 30;");
    const stamps = [codeHash([pkg])];
    expect(codeHash([pkg])).toBe(stamps[0] as string);
    writeFileSync(join(pkg, "compile.ts"), "export const FPS = 25;");
    stamps.push(codeHash([pkg]));
    writeFileSync(join(pkg, "lengths.ts"), "export const lengthOf = () => 1;");
    stamps.push(codeHash([pkg]));
    // Only code counts: a note beside it doesn't change the stamp.
    writeFileSync(join(pkg, "README.md"), "notes");
    expect(codeHash([pkg])).toBe(stamps[2] as string);
    expect(new Set(stamps).size).toBe(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an edited .cube gives a new stamp, so a changed built-in look misses the cache (#782)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-looks-"));
  try {
    writeFileSync(join(dir, "punchy.cube"), "LUT_3D_SIZE 2\n0 0 0\n");
    const before = codeHash([dir]);
    writeFileSync(join(dir, "punchy.cube"), "LUT_3D_SIZE 2\n0 0 0.1\n");
    expect(codeHash([dir])).not.toBe(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the ENGINE list covers timeline, audio and the files graph.ts builds with (#772)", () => {
  for (const p of ENGINE_CODE) expect(existsSync(p)).toBe(true);
  expect(ENGINE_CODE).toContain(LOOKS);
  const names = ENGINE_CODE.map((p) => p.split(/[\\/]/).slice(-2).join("/"));
  for (const want of [
    "timeline/src",
    "audio/src",
    "inspect/held.ts",
    "inspect/matrix.ts",
    "inspect/moves.ts",
    "inspect/probe.ts",
    "inspect/track.ts",
    "render/mix.ts",
    "render/caption-track.ts",
    "render/colours.ts",
    "render/cut.ts",
    "render/insert.ts",
    "render/project.ts",
    "render/sound-graph.ts",
    "color-grade/luts",
  ])
    expect(names).toContain(want);
  expect(codeHash(ENGINE_CODE)).toMatch(/^[0-9a-f]{64}$/);
});

test("files the name filter leaves out don't count towards a folder's 5,000", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-stamp-cap-"));
  try {
    mkdirSync(join(dir, "frames"));
    mkdirSync(join(dir, "lib"));
    for (let i = 0; i < 5200; i++) writeFileSync(join(dir, "frames", `${i}.png`), "");
    // A generator and what it imports, listed after the pictures, keyed as music.ts keys them.
    const key = () => {
      const hash = createHash("sha256");
      stampFolder(hash, dir, (f) => /\.m?js$/i.test(f));
      return hash.digest("hex");
    };
    writeFileSync(join(dir, "gen.js"), "");
    writeFileSync(join(dir, "lib", "h.js"), "");
    const keys = [key()];
    writeFileSync(join(dir, "gen.js"), "1");
    keys.push(key());
    writeFileSync(join(dir, "lib", "h.js"), "12");
    keys.push(key());
    expect(new Set(keys).size).toBe(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
