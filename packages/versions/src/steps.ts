import { realpathSync } from "node:fs";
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

export function exec(cmd: Cmd): Run {
  for (let tries = 0; ; tries++) {
    const stdin = cmd.stdin === undefined ? "ignore" : Buffer.from(cmd.stdin);
    const r = Bun.spawnSync(argv(cmd), { stdin });
    const run = result(r.exitCode, r.stdout, r.stderr.toString());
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
