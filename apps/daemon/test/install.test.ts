import { expect, setDefaultTimeout, test } from "bun:test";
import { spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Each test runs the installer and the scripts it writes, all of them new, and a Mac checks a new
// script before its first run: on a busy one that's seconds, over Bun's 5 (#1119).
setDefaultTimeout(30_000);

/**
 * The installers: an old Bun (#856), Ctrl-C (#874, #1045), a custom home (#875), errors on
 * Windows (#876).
 */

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
  for (const name of ["brew", "ffmpeg", "unzip", "curl"]) stub(join(bin, name), "exit 0");
  stub(join(bin, "git"), `[ "$3" = describe ] && echo v1.0.0; exit 0`);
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

sh("older Buns go after an update, but for the one before and anything else (#1359)", () => {
  const p = pretend("Linux");
  const bin = join(p.mb, "bin");
  for (const name of ["bun-1.2.0", "bun-1.3.0", "bun-1.4.0", "bun-1.5.0", "bun-mine"]) {
    mkdirSync(join(bin, name), { recursive: true });
    writeFileSync(join(bin, name, "bun"), "");
  }
  writeFileSync(join(bin, "bun-1.2.0", "notes.txt"), "theirs");
  // Windows', in a home both use: not the one before here.
  mkdirSync(join(bin, "bun-1.4.1"));
  writeFileSync(join(bin, "bun-1.4.1", "bun.exe"), "");
  const r = Bun.spawnSync(["bash", p.script], { cwd: p.home, env: p.env });
  expect(r.exitCode).toBe(0);
  expect(
    readdirSync(bin)
      .filter((n) => n.startsWith("bun-"))
      .sort(),
  ).toEqual(
    // 1.4.2 is this release's, 1.4.0 the one before, 1.5.0 a newer install's.
    ["bun-1.2.0", "bun-1.4.0", "bun-1.4.1", "bun-1.4.2", "bun-1.5.0", "bun-mine"],
  );
  expect(readdirSync(join(bin, "bun-1.2.0"))).toEqual(["notes.txt"]);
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

/** `pretend` with the real git, and a small repo on this disk where the installer's would be. */
function withRepo() {
  const p = pretend("Darwin", { bunVersion: "1.4.2" });
  const dir = join(p.home, "mockingbird");
  const origin = join(p.home, "origin");
  rmSync(join(p.home, "stubs", "git"));
  rmSync(dir, { recursive: true });
  // While `slow` exists, a checkout takes 0.1 s a file and says it has begun. A `meanwhile` is run
  // as the files are written.
  const config = (url: string) =>
    writeFileSync(
      join(p.home, ".gitconfig"),
      `[user]\nname = x\nemail = x@x\n[url "${url}"]\ninsteadOf = https://github.com/NirjharBhattacharjee/mockingbird.git
[filter "slow"]\nclean = cat\nsmudge = "[ ! -e '${p.home}/meanwhile' ] || sh '${p.home}/meanwhile' >/dev/null; [ ! -e '${p.home}/slow' ] || { echo >>'${p.home}/begun'; sleep 0.1; }; cat"\n`,
    );
  config(origin);
  const env = { ...p.env, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (at: string, ...args: string[]) => {
    const r = Bun.spawnSync(["git", "-C", at, ...args], { env });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
    return `${r.stdout}`.trim();
  };
  mkdirSync(origin);
  git(origin, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(origin, ".gitattributes"), "*.txt filter=slow\n");
  writeFileSync(join(origin, "package.json"), '{ "name": "mockingbird" }');
  const release = (tag: string) => {
    // On both sides of package.json, so a clone can be stopped with it and without.
    for (let n = 0; n < 8; n++) {
      writeFileSync(join(origin, `${n % 2 ? "a" : "z"}${n}.txt`), `${tag} ${n}\n`);
    }
    git(origin, "add", "-A");
    git(origin, "commit", "--quiet", "-m", tag);
    git(origin, "tag", tag);
  };
  release("v1.0.0");
  const run = () => {
    const r = Bun.spawnSync(["bash", p.script], { cwd: p.home, env });
    return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
  };
  /** Installs, with Ctrl-C (once, or twice) once the checkout has written `files` files. */
  const interrupted = async (files: number, times = 1) => {
    writeFileSync(join(p.home, "slow"), "");
    rmSync(join(p.home, "begun"), { force: true });
    const child = spawn("bash", [p.script], { cwd: p.home, env, detached: true, stdio: "ignore" });
    const ended = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
    const begun = () =>
      existsSync(join(p.home, "begun")) ? readFileSync(join(p.home, "begun"), "utf8").length : 0;
    for (let i = 0; i < 1000 && begun() < files; i++) await Bun.sleep(10);
    expect(begun()).toBeGreaterThanOrEqual(files);
    for (let i = 0; i < times; i++) {
      process.kill(-(child.pid as number), "SIGINT");
      await Bun.sleep(20);
    }
    const code = await ended;
    rmSync(join(p.home, "slow"));
    return code;
  };
  const unfinished = () => readdirSync(p.home).filter((f) => f.includes("unfinished"));
  return { ...p, dir, git, release, run, interrupted, unfinished, config };
}

sh.each([
  [1, 1],
  [6, 1],
  [6, 2],
])(
  "Ctrl-C with %i files of the clone written (pressed %i times) leaves nothing, and the next install works (#1045)",
  async (files, times) => {
    const p = withRepo();
    expect(await p.interrupted(files, times)).toBe(130);
    expect(existsSync(p.dir)).toBe(false);
    expect(p.unfinished()).toEqual([]);
    const again = p.run();
    expect(again.out).toContain("All set.");
    expect(again.code).toBe(0);
    expect(p.git(p.dir, "status", "--porcelain")).toBe("");
    expect(p.unfinished()).toEqual([]);
  },
  30_000,
);

sh.each([1, 2])(
  "Ctrl-C during an update (pressed %i times) stops the install with the clone whole (#1045)",
  async (times) => {
    const p = withRepo();
    expect(p.run().code).toBe(0);
    p.release("v1.0.1");
    writeFileSync(join(p.dir, "mine.md"), "notes");
    writeFileSync(p.log, "");
    expect(await p.interrupted(2, times)).toBe(130);
    // It stopped there: the dependencies weren't installed.
    expect(readFileSync(p.log, "utf8")).not.toContain("install --frozen-lockfile");
    expect(p.git(p.dir, "status", "--porcelain")).toBe("?? mine.md");
    const again = p.run();
    expect(again.out).toContain("All set.");
    expect(p.git(p.dir, "describe", "--tags")).toBe("v1.0.1");
    expect(readFileSync(join(p.dir, "mine.md"), "utf8")).toBe("notes");
  },
  30_000,
);

sh(
  "a clone with the user's changes is refused and left as it is (#1045)",
  () => {
    const p = withRepo();
    expect(p.run().code).toBe(0);
    p.release("v1.0.1");
    writeFileSync(join(p.dir, "a1.txt"), "my own words");
    rmSync(join(p.dir, "z2.txt"));
    const r = p.run();
    expect(r.code).toBe(1);
    expect(r.out).toContain("has local changes, so it wasn't updated");
    expect(r.out).toContain("move that folder away");
    expect(readFileSync(join(p.dir, "a1.txt"), "utf8")).toBe("my own words");
    expect(existsSync(join(p.dir, "z2.txt"))).toBe(false);
    expect(p.git(p.dir, "describe", "--tags")).toBe("v1.0.0");
    expect(p.unfinished()).toEqual([]);
  },
  30_000,
);

sh(
  "what's already where the code goes stays, a folder or a link to a missing drive (#1045)",
  () => {
    // What an older installer left when it was stopped before package.json.
    const p = withRepo();
    mkdirSync(join(p.dir, ".git"), { recursive: true });
    writeFileSync(join(p.dir, "mine.md"), "notes");
    const r = p.run();
    expect(r.code).toBe(1);
    expect(r.out).toContain("move that folder away");
    expect(readdirSync(p.dir).sort()).toEqual([".git", "mine.md"]);
    // Moved away, as it says, the install works.
    Bun.spawnSync(["mv", p.dir, `${p.dir}-old`]);
    expect(p.run().code).toBe(0);
    expect(readFileSync(join(`${p.dir}-old`, "mine.md"), "utf8")).toBe("notes");

    rmSync(p.dir, { recursive: true });
    symlinkSync(join(p.home, "unplugged", "code"), p.dir);
    expect(p.run().code).toBe(1);
    expect(lstatSync(p.dir).isSymbolicLink()).toBe(true);
    expect(p.unfinished()).toEqual([]);
  },
  30_000,
);

sh.each([
  ["a folder", 'mkdir -p "$HOME/mockingbird"'],
  ["a link to a folder", 'mkdir -p "$HOME/theirs"; ln -sfn "$HOME/theirs" "$HOME/mockingbird"'],
  ["a link to nowhere", 'ln -sfn "$HOME/unplugged" "$HOME/mockingbird"'],
])(
  "%s made where the code goes during the clone is left alone, and the install says so (#1045)",
  (_, made) => {
    const p = withRepo();
    writeFileSync(join(p.home, "meanwhile"), made);
    const r = p.run();
    expect(r.code).toBe(1);
    expect(r.out).toContain("already exists and isn't a clone of mockingbird");
    expect(r.out).not.toContain("All set.");
    // Still theirs, with nothing put inside.
    expect(lstatSync(p.dir).isSymbolicLink()).toBe(made.includes("ln "));
    if (existsSync(p.dir)) expect(readdirSync(p.dir)).toEqual([]);
    expect(p.unfinished()).toEqual([]);
  },
  30_000,
);

sh(
  "a clone that fails by itself says why and leaves nothing (#1045)",
  () => {
    const p = withRepo();
    p.config(join(p.home, "nowhere"));
    const r = p.run();
    expect(r.code).toBe(1);
    expect(r.out).toContain("code failed");
    expect(r.out).toContain("nowhere");
    expect(existsSync(p.dir)).toBe(false);
    expect(p.unfinished()).toEqual([]);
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
