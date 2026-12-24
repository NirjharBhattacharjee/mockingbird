import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../src/cli.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

/** The real command, in a home of its own, with a time limit so a server that starts can't hang it. */
function run(...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "mb-help-"));
  const mb = join(home, "mb");
  mkdirSync(mb);
  writeFileSync(join(mb, "kept"), "");
  try {
    const r = Bun.spawnSync([process.execPath, cli, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, MOCKINGBIRD_HOME: mb },
      stdin: "ignore",
      timeout: 10_000,
    });
    return { code: r.exitCode, out: `${r.stdout}${r.stderr}`, holds: readdirSync(mb) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** Help was printed, exit 0, and nothing was done: what's in its home is as it was. */
function helps(args: string[], command: string) {
  const { code, out, holds } = run(...args);
  expect({ args, code, holds }).toEqual({ args, code: 0, holds: ["kept"] });
  expect(out.toLowerCase()).toContain(`usage: mockingbird ${command}`);
  return out;
}

describe("--help does nothing but help (#935)", () => {
  // Every listed command, so a new one is covered without touching this.
  for (const { name } of COMMANDS) {
    test(name, () => {
      const words = name.split(" ");
      for (const flag of ["--help", "-h"]) helps([...words, flag], words[0] as string);
    }, 30_000);
  }

  test("models names its flags", () => {
    for (const words of [["models"], ["models", "use"], ["models", "pull"]]) {
      const out = helps([...words, "--help"], "models");
      for (const flag of ["--language", "--default", "--sha256", "--as"]) {
        expect(out).toContain(flag);
      }
    }
    expect(helps(["uninstall", "--help"], "uninstall")).toContain("--yes");
  }, 30_000);

  test("after other arguments too", () => {
    for (const args of [
      ["uninstall", "--yes", "--help"],
      ["models", "use", "--help"],
      ["models", "pull", "large-v3", "-h"],
      ["dictionary", "add", "--help"],
      ["projects", "new", "-h"],
    ]) {
      helps(args, args[0] as string);
    }
  }, 30_000);

  test("after --, it's a file's name", () => {
    const { code, out } = run("transcribe", "--", "--help");
    expect(code).toBe(1);
    expect(out).toContain("--help");
    expect(out).not.toContain("Usage:");
  });
});
