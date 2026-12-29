import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { NoGit } from "./told.ts";

/**
 * Which git runs (#1361), and what's said when none can. Everything that starts git gets it here:
 * the first one that counts, not the first there is, since a window started from the Finder has
 * Apple's stand-in before Homebrew's.
 */

export type Reason = "none" | "tools" | "licence" | "old" | "broken";

/** Why there's no git to run. */
export type Missing = {
  reason: Reason;
  /** The version there is, when it's too old. */
  version?: string;
  /** What to type to mend it. */
  command?: string;
  /** What the user is told, by the page and by everything that needed git: the same words wherever they're read. */
  said: string;
  /** `said` on the computer itself, without how to mend it. */
  what: string;
  /** For doctor: what was seen, and how to mend it. */
  why?: string;
  fix: string;
};

/** What a run printed, on both its outputs, and how it ended. */
export type Ran = { code: number; out: string; timedOut?: boolean };

export type LookOptions = {
  platform?: string;
  /** The gits to try, in order; those on the PATH unless given. */
  gits?: string[];
  /** Any version does: for taking mockingbird off a computer with an old one. */
  any?: boolean;
  /** Where Apple's own git is. */
  apples?: string;
};

/** The first with `worktree repair` (2.29): without it a project that was moved loses its threads. */
const NEEDS = [2, 29] as const;
/** How long a git may take to say its version. */
const ANSWER_MS = 10_000;

const isProgram = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Every git on the PATH as it is now, then where Git for Windows is put: a PATH `winget` changed isn't this process's. */
export function gitsHere(platform: string = process.platform, env = process.env): string[] {
  const windows = platform === "win32";
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const all = dirs.map((dir) => resolve(dir, windows ? "git.exe" : "git"));
  if (windows && env.ProgramFiles) all.push(join(env.ProgramFiles, "Git", "cmd", "git.exe"));
  return [...new Set(all)].filter(isProgram);
}

const NEED = "Projects and versions need";
const INSTALL = "xcode-select --install";

function missingFor(reason: Reason, platform: string, more: Partial<Missing> = {}): Missing {
  const mac = platform === "darwin";
  const windows = platform === "win32";
  const on = mac ? "this Mac" : "this computer";
  const install = mac
    ? `\`${INSTALL}\``
    : windows
      ? "`winget install Git.Git`"
      : "install git with your system's package manager, for example `sudo apt install git`";
  if (reason === "tools") {
    const tools = `${NEED} Apple's command line tools, which aren't on`;
    return {
      reason,
      command: INSTALL,
      what: `${tools} ${on}.`,
      // Read on another device too, where "this Mac" would be the wrong one.
      said: `${tools} the Mac that runs mockingbird. Run \`${INSTALL}\` in Terminal there.`,
      fix: install,
      ...more,
    };
  }
  if (reason === "licence") {
    const command = "sudo xcodebuild -license";
    const what = `${NEED} Apple's command line tools, and their licence hasn't been accepted on ${on}.`;
    const said = `${what} Run \`${command}\` in Terminal.`;
    return { reason, command, what, said, fix: `\`${command}\``, ...more };
  }
  if (reason === "none") {
    const what = `${NEED} a free program called Git, which isn't on ${on}.`;
    const command = windows ? "winget install Git.Git" : "sudo apt install git";
    const how = windows
      ? `Run \`${command}\` in PowerShell.`
      : `Install it with your system's package manager, for example \`${command}\`.`;
    return { reason, command, what, said: `${what} ${how}`, fix: install, ...more };
  }
  if (reason === "old") {
    const what = `${NEED} Git ${NEEDS.join(".")} or later. This computer has ${more.version}.`;
    const fix = windows
      ? "`winget upgrade Git.Git`"
      : "install a newer git: git-scm.com has one for each system";
    return { reason, what, said: what, fix, ...more };
  }
  const command = "mockingbird doctor";
  const what = `${NEED} a program called Git, and the one on ${on} won't start.`;
  const said = `${NEED} a program called Git, and the one on this computer won't start. Run \`${command}\` to see why.`;
  return { reason, command, what, said, fix: `install it again: ${install}`, ...more };
}

const lastLine = (r: Ran) =>
  r.timedOut
    ? `it took over ${ANSWER_MS / 1000} s to say its version`
    : r.out.trim().split("\n").at(-1) || `exit ${r.code}`;

/**
 * Why Apple's own git can't be run, if it can't. A Mac always has one, and without the command
 * line tools running it opens their install window, each time. `xcode-select -p` never does.
 */
function* noTools(platform: string): Generator<string[], Missing | undefined, Ran> {
  const r = yield ["xcode-select", "-p"];
  const at = r.out.trim();
  if (r.code !== 0 || !at) return missingFor("tools", platform);
  // DEVELOPER_DIR may name Xcode.app itself, which `-p` prints as it is.
  if (
    ["usr/bin/git", "Contents/Developer/usr/bin/git"].some((name) => existsSync(join(at, name)))
  ) {
    return;
  }
  // The folder is still chosen, but an upgrade of macOS emptied it.
  return missingFor("tools", platform, {
    why: `they aren't at ${at}`,
    fix: `\`${INSTALL}\`, then \`sudo xcode-select --reset\``,
  });
}

/** Looks for the first git that counts, and says why the first there is doesn't when none do. */
function* looking(o: LookOptions = {}): Generator<string[], string | Missing, Ran> {
  const platform = o.platform ?? process.platform;
  const mac = platform === "darwin";
  let first: Missing | undefined;
  for (const at of o.gits ?? gitsHere(platform)) {
    if (mac && isApples(at, o.apples)) {
      const none = yield* noTools(platform);
      if (none) {
        first ??= none;
        continue;
      }
    }
    const r = yield [at, "--version"];
    const [, major, minor] = r.out.match(/^git version (\d+)\.(\d+)/m) ?? [];
    if (r.code !== 0 || !major) {
      // Xcode's git won't run until its licence is accepted, and installing again doesn't do that.
      const licence = mac && /license/i.test(r.out);
      const why = `${at}: ${lastLine(r)}`;
      first ??= missingFor(licence ? "licence" : "broken", platform, { why });
      continue;
    }
    const newer = Number(major) - NEEDS[0] || Number(minor) - NEEDS[1];
    if (o.any || newer >= 0) return at;
    first ??= missingFor("old", platform, { version: `${major}.${minor}`, why: at });
  }
  // A Mac with none has a PATH without Apple's folder: the tools are still what it needs.
  return first ?? missingFor(mac ? "tools" : "none", platform);
}

/** Whether `at` is Apple's own git, by any name. */
function isApples(at: string, apples = "/usr/bin/git"): boolean {
  try {
    return realpathSync.native(at) === apples;
  } catch {
    return at === apples;
  }
}

/** Looks with each program run by `run`. */
export function look(run: (argv: string[], ms: number) => Ran, o?: LookOptions): string | Missing {
  const steps = looking(o);
  let s = steps.next();
  while (!s.done) s = steps.next(run(s.value, ANSWER_MS));
  return s.value;
}

/** `look` without holding the thread; `signal` ends the program it's asking. */
async function lookAside(signal: AbortSignal): Promise<string | Missing> {
  const steps = looking();
  let s = steps.next();
  while (!s.done) s = steps.next(await runAside(s.value, signal));
  return s.value;
}

// The environment is given each time, or Bun looks on the PATH it was started with.
const how = () => ({
  env: process.env,
  stdin: "ignore" as const,
  stdout: "pipe" as const,
  stderr: "pipe" as const,
  timeout: ANSWER_MS,
  killSignal: "SIGKILL" as const,
});
const unstarted = (error: unknown): Ran => ({
  code: 127,
  out: error instanceof Error ? error.message : String(error),
});

function runHere(argv: string[]): Ran {
  try {
    const r = Bun.spawnSync(argv, how());
    return {
      code: r.exitCode ?? 1,
      out: `${r.stdout}${r.stderr}`,
      timedOut: !!r.exitedDueToTimeout,
    };
  } catch (error) {
    return unstarted(error);
  }
}

async function runAside(argv: string[], signal: AbortSignal): Promise<Ran> {
  try {
    const p = Bun.spawn(argv, { ...how(), signal });
    const code = await p.exited;
    // Ended by us: what it started can still hold its outputs open, so they aren't read.
    if (p.signalCode === "SIGKILL") return { code: 1, out: "", timedOut: true };
    const out = await Promise.all([p.stdout, p.stderr].map((s) => new Response(s).text()));
    return { code, out: out.join("") };
  } catch (error) {
    return unstarted(error);
  }
}

/** What the last look found. It's of one PATH, and a test's changes. */
type Known = { path: string; at: number; git?: string; missing?: Missing };
let known: Known | undefined;
/** How many servers are looking by themselves, so nothing else in this process does. */
let watching = 0;
/** How long a missing git is remembered, so one just installed is found without a restart. */
const AGAIN_MS = 5000;

const pathNow = () => process.env.PATH ?? "";
const learn = (path: string, got: string | Missing): Known => {
  known = {
    path,
    at: performance.now(),
    ...(typeof got === "string" ? { git: got } : { missing: got }),
  };
  return known;
};

function current(): Known {
  const path = pathNow();
  // On a server a look would hold every request, up to 10 s for a git that hangs: it does its own.
  if (known?.path === path) {
    if (known.git || watching || performance.now() - known.at < AGAIN_MS) return known;
  }
  return learn(path, look(runHere));
}

/** Why there's no git to run, or undefined when there is one. */
export const missingGit = (): Missing | undefined => current().missing;

/** The same from memory alone, for a request that mustn't wait. */
export const lastMissing = (): Missing | undefined => known?.missing;

/** The git to run. Throws `NoGit` when there's none. */
export function gitPath(): string {
  const { git, missing } = current();
  if (git) return git;
  throw new NoGit(missing as Missing);
}

/** Any git that starts, however old: for `uninstall`, which asks an old one nothing it can't answer. */
export function gitAny(): string | undefined {
  const got = look(runHere, { any: true });
  return typeof got === "string" ? got : undefined;
}

function forget(git: string): void {
  if (known?.git !== git) return;
  if (watching)
    learn(known.path, missingFor("broken", process.platform)); // until its next look
  else known = undefined;
}

/** The codes a program that's gone, or can't be run any more, is refused with. Not EAGAIN or EMFILE: that's the computer's. */
const GONE = new Set(["ENOENT", "EACCES", "EPERM", "ENOEXEC"]);

/** Starts git by `run`. One that was found and has gone is looked for again, once. */
export function withGit<T>(run: (git: string) => T): T {
  const git = gitPath();
  try {
    return run(git);
  } catch (error) {
    if (!GONE.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
    forget(git);
    return run(gitPath());
  }
}

/** Forgets `git` when `err`, what it said as it failed, is Apple's word that it can't run: its tools went, or a new Xcode has a licence to accept. */
export function heard(git: string | undefined, err: string): void {
  if (git && /^xcode-select: |xcodebuild -license/m.test(err)) forget(git);
}

/**
 * Looks once, and then, while git is missing, every `every` ms without holding the thread;
 * `changed` is called when the answer changes. Until it's stopped nothing else here looks.
 */
export async function watchGit(changed: () => void, every = AGAIN_MS): Promise<() => void> {
  watching++;
  const ended = new AbortController();
  const again = async () => {
    const path = pathNow();
    const got = await lookAside(ended.signal);
    if (!ended.signal.aborted) learn(path, got);
  };
  if (!(known?.git && known.path === pathNow())) await again();
  const now = () => JSON.stringify(known?.missing);
  let told = now();
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (known?.missing) await again();
      if (ended.signal.aborted || now() === told) return;
      told = now();
      changed();
    } catch (error) {
      console.error(`mockingbird: looking for git: ${(error as Error).message}`);
    } finally {
      busy = false;
    }
  }, every);
  timer.unref();
  return () => {
    if (ended.signal.aborted) return;
    watching--;
    clearInterval(timer);
    ended.abort();
  };
}
