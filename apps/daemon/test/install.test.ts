import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The installers: an old Bun (#856), Ctrl-C (#874), a custom home (#875), errors on Windows (#876). */

const SCRIPTS = resolve(import.meta.dir, "../../../scripts");
const sh = process.platform === "win32" ? test.skip : test;

/**
 * install.sh run on a pretend system, with a throwaway home and every command
 * it would change something with stubbed. `calls` is what ran, in order.
 */
function pretend(
  system: "Darwin" | "Linux",
  opts: { mbHome?: string; bunVersion?: string; env?: Record<string, string> } = {},
) {
  const home = mkdtempSync(join(tmpdir(), "mb-install-"));
  const bin = join(home, "stubs");
  const mb = resolve(home, opts.mbHome ?? ".mockingbird");
  const dir = join(home, "mockingbird");
  const log = join(home, "calls");
  const stub = (path: string, body: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  };
  const bun = (path: string, name: string, version: string) =>
    stub(
      path,
      `[ "$1" = --version ] && { echo ${version}; exit; }
echo "${name} $* home=$MOCKINGBIRD_HOME" >>"${log}"
# A model download that doesn't end, for Ctrl-C.
[ "$3" = pull ] && [ -n "$PULL_HANGS" ] && { echo $$ >"${home}/pull.pid"; exec sleep 30; }
exit 0`,
    );
  stub(join(bin, "uname"), `[ "$1" = -s ] && echo ${system} || echo x86_64`);
  for (const name of ["git", "brew", "ffmpeg", "unzip", "curl"]) stub(join(bin, name), "exit 0");
  bun(join(bin, "bun"), "old", opts.bunVersion ?? "1.3.14");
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
  const env = {
    HOME: home,
    PATH: `${bin}:/usr/bin:/bin`,
    SHELL: "/bin/sh",
    ...(opts.mbHome && { MOCKINGBIRD_HOME: opts.mbHome }),
    ...opts.env,
  };
  return { home, mb, log, script, env };
}

function install(...args: Parameters<typeof pretend>) {
  const { home, mb, log, script, env } = pretend(...args);
  const r = Bun.spawnSync(["bash", script], { cwd: home, env });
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
  expect(shim).toContain(`export PATH='${join(r.mb, "bin", "bun-1.4.2")}':"$PATH"`);
});

sh("a Bun that prints no version isn't called just older, and musl is told the version", () => {
  expect(install("Darwin", { bunVersion: "" }).out).toContain("is older, or doesn't run");
  const sh = readFileSync(join(SCRIPTS, "install.sh"), "utf8");
  expect(sh).toContain("Install a Bun 1.4 or newer that runs here");
});

sh(
  "Ctrl-C stops the model download too, with 130, and leaves a calling script running (#874)",
  async () => {
    const p = pretend("Darwin", { bunVersion: "1.4.2", env: { PULL_HANGS: "1" } });
    // Its own process group, as a terminal gives it: Ctrl-C signals the group.
    const status = join(p.home, "status");
    const caller = `trap : INT; bash '${p.script}'; echo $? >'${status}'`;
    const run = spawn("bash", ["-c", caller], {
      cwd: p.home,
      env: p.env,
      detached: true,
      stdio: "ignore",
    });
    const running = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(50);
      return done();
    };
    const pidFile = join(p.home, "pull.pid");
    let pull = 0;
    try {
      expect(await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "")).toBe(
        true,
      );
      pull = Number(readFileSync(pidFile, "utf8"));
      process.kill(-(run.pid as number), "SIGINT");
      expect(await until(() => !running(pull))).toBe(true);
      expect(await until(() => existsSync(status) && readFileSync(status, "utf8") !== "")).toBe(
        true,
      );
      expect(readFileSync(status, "utf8")).toBe("130\n");
    } finally {
      if (pull && running(pull)) process.kill(pull, "SIGKILL");
    }
  },
  30_000,
);

sh("the command keeps the home it was installed with (#875)", () => {
  // Relative, with a space.
  const r = install("Darwin", { bunVersion: "1.4.2", mbHome: "big disk/mb" });
  expect(r.code).toBe(0);
  const mb = realpathSync(r.mb);
  const shim = join(r.home, ".local", "bin", "mockingbird");
  const homeSeen = (env: Record<string, string>) => {
    const log = join(r.home, "calls");
    writeFileSync(log, "");
    Bun.spawnSync([shim, "status"], { cwd: "/", env: { HOME: r.home, ...env } });
    return readFileSync(log, "utf8").match(/home=(.*)/)?.[1] ?? "";
  };
  expect(realpathSync(homeSeen({}))).toBe(mb);
  expect(homeSeen({ MOCKINGBIRD_HOME: "/elsewhere" })).toBe("/elsewhere");
  // Every step got the absolute one too, the model download from inside the clone.
  expect(r.calls).not.toContain("home=big disk");
});

sh(
  "a home with shell characters stays text, and a plain update keeps it (#875)",
  () => {
    const name = "o'd } $HOME `false` $(touch pwned) x";
    const p = pretend("Linux", { mbHome: name });
    const run = (env: Record<string, string>) =>
      Bun.spawnSync(["bash", p.script], { cwd: p.home, env });
    expect(run(p.env).exitCode).toBe(0);
    const { MOCKINGBIRD_HOME: _, ...plain } = p.env as Record<string, string>;
    writeFileSync(p.log, "");
    expect(run(plain).exitCode).toBe(0);
    const mb = realpathSync(p.mb);
    expect(readFileSync(p.log, "utf8")).toContain(`home=${mb}\n`);
    writeFileSync(p.log, "");
    const shim = join(p.home, ".local", "bin", "mockingbird");
    Bun.spawnSync([shim, "status"], { cwd: p.home, env: { HOME: p.home } });
    // The pinned Bun, from inside that home, ran with it.
    expect(readFileSync(p.log, "utf8")).toMatch(/^pinned .*status/);
    expect(readFileSync(p.log, "utf8")).toContain(`home=${mb}\n`);
    expect(existsSync(join(p.home, "pwned"))).toBe(false);
  },
  30_000,
);

sh("an update says when the home it remembers isn't there (#875)", () => {
  const p = pretend("Darwin", { bunVersion: "1.4.2" });
  const gone = join(p.home, "unplugged", "mb");
  mkdirSync(join(p.home, ".local", "bin"), { recursive: true });
  writeFileSync(
    join(p.home, ".local", "bin", "mockingbird"),
    `[ -n "\${MOCKINGBIRD_HOME:-}" ] || export MOCKINGBIRD_HOME='${gone}'\n`,
  );
  const r = Bun.spawnSync(["bash", p.script], { cwd: p.home, env: p.env });
  expect(r.exitCode).toBe(1);
  expect(`${r.stderr}`).toContain(`${gone}, where mockingbird was installed, isn't there`);
  expect(existsSync(gone)).toBe(false);
});

// Runs where there's a PowerShell (CI's runners have one).
const powershell = Bun.which("pwsh") ?? Bun.which("powershell");
test("install.ps1's errors don't end an `irm | iex` session (#876)", () => {
  const ps1 = join(SCRIPTS, "install.ps1");
  expect(readFileSync(ps1, "utf8")).not.toMatch(/^\s*exit\b/m);
  if (!powershell) return;
  // Fails on the processor check, before anything is made or downloaded.
  const r = Bun.spawnSync(
    [
      powershell,
      "-NoProfile",
      "-Command",
      `try { Get-Content -Raw '${ps1}' | iex } catch {}; 'still here'`,
    ],
    { env: { ...process.env, PROCESSOR_ARCHITECTURE: "ARM64" } },
  );
  expect(`${r.stdout}`).toContain("error: mockingbird on Windows needs");
  expect(`${r.stdout}`).toContain("still here");
}, 60_000);

test("install.ps1 counts a Bun older than 1.4 as none", () => {
  const ps1 = readFileSync(join(SCRIPTS, "install.ps1"), "utf8");
  const old = new RegExp(ps1.match(/--version\)"? -match '([^']+)'/)?.[1] ?? "(?!)");
  // "" is one that printed nothing: broken.
  for (const v of ["", "0.9.0", "1.2.23", "1.3.14"]) expect(old.test(v)).toBe(true);
  for (const v of ["1.4.0", "1.4.2", "1.10.0", "2.0.0"]) expect(old.test(v)).toBe(false);
});
