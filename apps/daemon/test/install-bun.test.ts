import { expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The installers and a Bun older than 1.4, which can't read bun.lock (#856). */

const SCRIPTS = resolve(import.meta.dir, "../../../scripts");
const sh = process.platform === "win32" ? test.skip : test;

/**
 * install.sh run on a pretend system, with a throwaway home and every command
 * it would change something with stubbed. `calls` is what ran, in order.
 */
function install(system: "Darwin" | "Linux") {
  const home = mkdtempSync(join(tmpdir(), "mb-install-"));
  const bin = join(home, "stubs");
  const mb = join(home, ".mockingbird");
  const dir = join(home, "mockingbird");
  const log = join(home, "calls");
  const stub = (path: string, body: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  };
  const bun = (path: string, name: string, version: string) =>
    stub(path, `[ "$1" = --version ] && { echo ${version}; exit; }\necho "${name} $*" >>"${log}"`);
  stub(join(bin, "uname"), `[ "$1" = -s ] && echo ${system} || echo x86_64`);
  for (const name of ["git", "brew", "ffmpeg", "unzip", "curl"]) stub(join(bin, name), "exit 0");
  bun(join(bin, "bun"), "old", "1.3.14");
  // Linux's pinned Bun, already there, so nothing is downloaded.
  bun(join(mb, "bin", "bun-1.4.2", "bun"), "pinned", "1.4.2");
  // An existing install and its model: an update, with no disk space check.
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, "package.json"), '{ "name": "mockingbird" }');
  mkdirSync(join(mb, "models"), { recursive: true });
  writeFileSync(join(mb, "models", "ggml-small-q5_1.bin"), "");
  // A copy outside any clone, as `curl | bash` runs it.
  const script = join(home, "s", "install.sh");
  mkdirSync(join(home, "s"));
  copyFileSync(join(SCRIPTS, "install.sh"), script);
  writeFileSync(log, "");
  const r = Bun.spawnSync(["bash", script], {
    cwd: home,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: "/bin/sh" },
  });
  return {
    code: r.exitCode,
    out: `${r.stdout}${r.stderr}`,
    calls: readFileSync(log, "utf8"),
    home,
    mb,
  };
}

sh("on macOS an old Bun stops the install before the code is touched, saying how to update", () => {
  const r = install("Darwin");
  expect(r.code).toBe(1);
  expect(r.out).toContain("Bun 1.4.0 or newer");
  expect(r.out).toContain("bun upgrade");
  expect(r.out).toContain("brew upgrade bun");
  expect(r.out).not.toContain("Installing mockingbird");
});

sh("on Linux an old Bun is passed over for the pinned one, in the shim too", () => {
  const r = install("Linux");
  expect(r.out).toContain("All set.");
  expect(r.code).toBe(0);
  expect(r.calls).toContain("pinned install --frozen-lockfile");
  expect(r.calls).not.toContain("old ");
  const shim = readFileSync(join(r.home, ".local", "bin", "mockingbird"), "utf8");
  expect(shim).toContain(`export PATH="${join(r.mb, "bin", "bun-1.4.2")}:$PATH"`);
});

test("install.ps1 counts a Bun older than 1.4 as none", () => {
  const ps1 = readFileSync(join(SCRIPTS, "install.ps1"), "utf8");
  const old = new RegExp(ps1.match(/--version\) -match '([^']+)'/)?.[1] ?? "(?!)");
  for (const v of ["0.9.0", "1.2.23", "1.3.14"]) expect(old.test(v)).toBe(true);
  for (const v of ["1.4.0", "1.4.2", "1.10.0", "2.0.0"]) expect(old.test(v)).toBe(false);
});
