import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/**
 * git work written once and run two ways (#629). A chain of git runs is a generator that
 * yields each command and is handed its result: `runSync` runs them in turn for the
 * command line and the MCP tools, `runAsync` without holding the workspace server's one
 * thread, so other requests are answered while a project is made.
 */

/** One run of git in `dir`, given `stdin` when it reads one. */
export type Cmd = { dir: string; args: string[]; stdin?: string };

/** What a run of git said: its output as text and as bytes, for a reader that counts them. */
export type Run = { ok: boolean; out: string; err: string; bytes: Buffer };

/** A chain of git runs that ends with a `T`. */
export type Steps<T> = Generator<Cmd, T, Run>;

/**
 * Arguments go straight to git, never through a shell. File names come back unquoted, so a
 * Bangla or accented name reads as itself. autocrlf off: Windows' git turns it on for
 * everyone, and a project file put back from a version would come back with CRLF line ends.
 */
const argv = ({ dir, args }: Cmd) => [
  "git",
  "-C",
  dir,
  "-c",
  "core.quotePath=false",
  "-c",
  "core.autocrlf=false",
  ...args,
];

const result = (code: number | null, out: Buffer, err: string): Run => ({
  ok: code === 0,
  out: out.toString(),
  err: err.trim(),
  bytes: out,
});

/**
 * An agent's edit and the workspace can both be saving: a run that finds the index locked
 * waits for the other and tries again, 20 times at most.
 */
const retry = (run: Run, tries: number) => !run.ok && run.err.includes("index.lock") && tries < 20;

/** A git run took longer than `within` gives it, or wasn't started after one that did. It says nothing about the folder. */
export class TooSlow extends Error {
  constructor() {
    super("mockingbird took too long to read the versions there.");
  }
}

/** How long `within` gives each run, and whether one was given up on. One thread, so one is enough. */
let limit: { ms: number; late: boolean } | undefined;

/**
 * Runs `read` with `ms` for each of its synchronous git runs (#1092): one still going then is
 * ended, and none after it is started. There's no limit on them together, so a slow git that
 * keeps finishing gets to an answer. Throws `TooSlow` if one was ended, even when something in
 * `read` caught it, so half an answer never gets out. Only for reading, since a save ended
 * halfway can leave a lock behind, and only for what's done when it returns, not a promise.
 */
export function within<T>(ms: number, read: () => T): T {
  if (limit) return read(); // the outer one's limit holds
  const mine = { ms, late: false };
  limit = mine;
  try {
    const got = read();
    if (!mine.late) return got;
  } catch (error) {
    if (!mine.late) throw error;
  } finally {
    limit = undefined;
  }
  throw new TooSlow();
}

/** A run this long is logged: nobody is answered while it goes. */
const SLOW_MS = 2000;

/** A command for the log: its options, what it does and versions' ids, but no path, name or note. */
const loggable = (args: string[]) => {
  const verb = args.findIndex((a) => !a.startsWith("-"));
  return args
    .map((a, i) => {
      const plain = i === verb || /^(--?[\w-]+(=[\w%-]*)?|[0-9a-f]{40})$/.test(a);
      // What follows `-m` is a note, though it may look like an option.
      return plain && args[i - 1] !== "-m" ? a : "…";
    })
    .join(" ");
};

/** One run of `cmd`, ended when it takes longer than `within` gives it. */
function once(cmd: Cmd): Run {
  const stdin = cmd.stdin === undefined ? "ignore" : Buffer.from(cmd.stdin);
  const from = performance.now();
  const late = (): never => {
    if (limit) limit.late = true;
    throw new TooSlow();
  };
  if (limit?.late) return late();
  const r = Bun.spawnSync(argv(cmd), {
    stdin,
    // No lock is taken just to save git time later, so ending the run leaves none.
    ...(limit && {
      timeout: limit.ms,
      killSignal: "SIGKILL",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    }),
  });
  const ended = !!limit && !!r.exitedDueToTimeout;
  const took = performance.now() - from;
  if (ended || took > SLOW_MS) {
    const how = ended ? "was given up on after" : "took";
    console.error(`mockingbird: git ${loggable(cmd.args)} ${how} ${(took / 1000).toFixed(1)} s`);
  }
  return ended ? late() : result(r.exitCode, r.stdout, r.stderr.toString());
}

/** What git has said of its own history since `askOnce` began: every run then is on one thread. */
let said: Map<string, { top: string; kind: string; run: Run }> | undefined;

/** Runs that only look, and change no answer. */
const LOOKS = new Set(["cat-file", "diff", "show", "status"]);

/**
 * The kind of answer `args` gets, by what can change it: `folder`, `head` or `index`. None for a
 * run that writes, or that looks at the files on disk, which change without git: those are
 * always asked.
 */
function kindOf(args: string[]): "folder" | "head" | "index" | undefined {
  const [verb = "", second = ""] = args;
  if (verb === "rev-parse") return second === "--show-toplevel" ? "folder" : "head";
  if (verb === "config") return second === "--get" ? "folder" : undefined;
  if (verb === "worktree") return second === "list" ? "folder" : undefined;
  if (["log", "ls-tree", "diff-tree", "merge-base"].includes(verb)) return "head";
  if (verb === "ls-files") return args.includes("-o") ? undefined : "index";
}

/**
 * Runs `work` with each thing it asks of git's history asked once (#1150): keeping a thread, and
 * saying what a keep would do, ask the same in several steps, and a run costs most on Windows.
 * A run that writes drops what it can change: a save in one of a project's folders leaves what
 * was said of another's, each with its own latest version and index.
 * Another process's save in between is seen after the next write, so `work` sees one history
 * until then. Only for what's done when it returns, not a promise.
 */
export function askOnce<T>(work: () => T): T {
  if (said) return work(); // the outer one's answers hold
  said = new Map();
  try {
    return work();
  } finally {
    said = undefined;
  }
}

/** Has git asked again, in an `askOnce`, for all it said before. */
export const askAgain = () => said?.clear();

export function exec(cmd: Cmd): Run {
  if (!said) return tried(cmd);
  const kind = kindOf(cmd.args);
  const top = existsSync(cmd.dir) ? realpathSync.native(cmd.dir) : cmd.dir;
  const key = JSON.stringify([top, cmd.args, cmd.stdin]);
  const had = kind && said.get(key);
  if (had) return had.run;
  const run = tried(cmd);
  if (kind) said.set(key, { top, kind, run });
  else drop(top, cmd.args);
  return run;
}

/** Drops the answers that the run `args` in `top` can have changed. */
function drop(top: string, args: string[]): void {
  const verb = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-c") ?? "";
  if (LOOKS.has(verb) || verb === "ls-files") return;
  const index = ["add", "update-index", "restore"].includes(verb);
  if (!index && verb !== "commit") askAgain(); // any other can change anything
  for (const [key, a] of said ?? []) {
    if (a.top === top && (a.kind === "index" || (!index && a.kind === "head"))) said?.delete(key);
  }
}

/** One run of `cmd`, tried again while another holds the index. */
function tried(cmd: Cmd): Run {
  for (let tries = 0; ; tries++) {
    const run = once(cmd);
    if (!retry(run, tries)) return run;
    Bun.sleepSync(100);
  }
}

async function execAsync(cmd: Cmd): Promise<Run> {
  for (let tries = 0; ; tries++) {
    const stdin = cmd.stdin === undefined ? "ignore" : new Blob([cmd.stdin]);
    const p = Bun.spawn(argv(cmd), { stdin, stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).arrayBuffer(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    const run = result(code, Buffer.from(out), err);
    if (!retry(run, tries)) return run;
    await Bun.sleep(100);
  }
}

// A run that can't be started (EAGAIN, EMFILE) is thrown into the steps, at the `yield` that
// asked for it, so their own `catch` tidies up.
export function runSync<T>(steps: Steps<T>): T {
  let s = steps.next();
  while (!s.done) {
    let r: Run;
    try {
      r = exec(s.value);
    } catch (error) {
      s = steps.throw(error);
      continue;
    }
    s = steps.next(r);
  }
  return s.value;
}

export async function runAsync<T>(steps: Steps<T>): Promise<T> {
  let s = steps.next();
  while (!s.done) {
    let r: Run;
    try {
      r = await execAsync(s.value);
    } catch (error) {
      s = steps.throw(error);
      continue;
    }
    s = steps.next(r);
  }
  return s.value;
}

/**
 * A repository's folder as one key: its real path, case-folded and in one Unicode form, so two
 * spellings of one folder are one key. A folder not made yet is its nearest made parent's, with
 * the rest joined on. ponytail: folded on every file system; where case matters, two folders
 * whose names differ only in case just wait for each other.
 */
export function repoKey(dir: string): string {
  const real = (d: string): string => {
    try {
      return realpathSync.native(d);
    } catch {
      const up = dirname(d);
      return up === d ? d : join(real(up), basename(d));
    }
  };
  return real(resolve(dir)).normalize("NFC").toLowerCase();
}

/** The last run queued for each repository, by `repoKey`. */
const queued = new Map<string, Promise<void>>();

/**
 * `runAsync`, once every run queued before it for the same repository has finished (#638). The
 * server's async git work on a repository goes through here, so two requests' runs in one
 * repository never interleave. The command line and the MCP tools are other processes, and
 * git's index lock (`retry`) is what keeps them apart.
 */
export function runInRepo<T>(dir: string, steps: Steps<T>): Promise<T> {
  const key = repoKey(dir);
  const run = (queued.get(key) ?? Promise.resolve()).then(() => runAsync(steps));
  const done = run.then(
    () => {},
    () => {},
  );
  queued.set(key, done);
  void done.then(() => {
    if (queued.get(key) === done) queued.delete(key);
  });
  return run;
}
