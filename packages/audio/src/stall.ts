import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Ending a program that has stopped making progress (#1393): a hung ffmpeg
 * would keep its job's place among the heavy jobs for ever. There's no limit on
 * how long one runs, only on how long it does nothing: its processor time, the
 * size of what it writes and the caller's own sign all have to stand still.
 */

/** How long a program may do nothing before it's ended. */
const STILL_MS = 5 * 60_000;
/** How often it's looked at within that. */
const LOOKS = 20;

export class Stalled extends Error {
  override name = "Stalled";
}

const signs = new WeakMap<object, () => unknown>();

/**
 * `sign` gives something that changes while `proc`'s work goes on, for one that
 * waits on a pipe this process feeds or reads: it can be idle for long and fine.
 */
export const alsoMoving = (proc: object, sign: () => unknown) => void signs.set(proc, sign);

type Table = Map<number, { parent: number; cpu: number }>;

/** `[dd-][hh:]mm:ss[.ff]`, as `ps` gives processor time, in ms. */
export function cpuMs(time: string): number {
  const [clock = "", days] = time.split("-").reverse();
  const seconds = clock.split(":").reduce((all, part) => all * 60 + Number(part), 0);
  return (seconds + Number(days ?? 0) * 86_400) * 1000;
}

/** Linux, from /proc: its `ps` counts in whole seconds, and may not be there. */
function fromProc(): Table {
  const table: Table = new Map();
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // After the name, which can hold spaces: state, parent, ..., utime and stime in 10 ms.
      const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      table.set(Number(pid), { parent: Number(f[1]), cpu: (Number(f[11]) + Number(f[12])) * 10 });
    } catch {
      // It ended while this was being read.
    }
  }
  return table;
}

const WINDOWS =
  'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.KernelModeTime + $_.UserModeTime)" }';

async function fromCommand(argv: string[], ms: (time: string) => number): Promise<Table> {
  const proc = Bun.spawn(argv, { stdin: "ignore", stderr: "ignore", timeout: 30_000 });
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error(`${argv[0]} failed`);
  const table: Table = new Map();
  for (const line of out.split("\n")) {
    const [pid, parent, time] = line.trim().split(/\s+/);
    if (time) table.set(Number(pid), { parent: Number(parent), cpu: ms(time) });
  }
  return table;
}

let latest: { at: number; table: Promise<Table | undefined> } | undefined;
/** Every process's parent and processor time, or undefined where they can't be read. */
function processes(): Promise<Table | undefined> {
  if (latest && Date.now() - latest.at < 25) return latest.table;
  const read = async () => {
    if (process.platform === "linux") return fromProc();
    if (process.platform === "win32") {
      // Counted in units of 100 ns.
      return fromCommand(["powershell", "-NoProfile", "-Command", WINDOWS], (t) => Number(t) / 1e4);
    }
    return fromCommand(["ps", "-A", "-o", "pid=,ppid=,time="], cpuMs);
  };
  latest = { at: Date.now(), table: read().catch(() => undefined) };
  return latest.table;
}

/** `pid` and all it started: a package manager's `ffmpeg` can be a wrapper that does no work. */
function tree(table: Table, pid: number): number[] {
  const all = [pid];
  for (let n = 0; n < all.length; n++) {
    for (const [child, { parent }] of table) if (parent === all[n]) all.push(child);
  }
  return all;
}

const sizeOf = (file: string) => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

/**
 * Watches `proc`, started as `cmd` in `cwd`, and ends it once it has done
 * nothing for five minutes: `proc.exited` then rejects with `Stalled`, which
 * says why. Where its processor time can't be read, it's left alone.
 */
export function watched<P extends Bun.Subprocess>(proc: P, cmd: string[], cwd = "."): P {
  const window = Number(process.env.MOCKINGBIRD_STALL_MS) || STILL_MS;
  // 1 s of processor time in five minutes. A program that's working takes far more;
  // a hung one only wakes now and then.
  const enough = window / 300;
  // The last argument is what an ffmpeg writes; `-` and a probe's input don't grow.
  const out = resolve(cwd, cmd.at(-1) ?? "-");
  const exited = proc.exited;
  let seen = { cpu: 0, size: 0, sign: undefined as unknown };
  // Looks in a row with nothing done, not time passed: a computer that slept isn't a hang.
  let still = 0;
  let looking = false;
  let stalled: Stalled | undefined;
  let fail: (error: Error) => void = () => {};
  const look = async () => {
    const table = await processes();
    if (stalled || proc.exitCode !== null || proc.signalCode !== null) return;
    if (!table?.has(proc.pid)) {
      still = 0;
      return;
    }
    const pids = tree(table, proc.pid);
    const cpu = pids.reduce((all, pid) => all + (table.get(pid)?.cpu ?? 0), 0);
    const [size, sign] = [sizeOf(out), signs.get(proc)?.()];
    if (cpu - seen.cpu >= enough || size !== seen.size || sign !== seen.sign) {
      seen = { cpu, size, sign };
      still = 0;
      return;
    }
    if (++still < LOOKS) return;
    const long = window >= 60_000 ? `${Math.round(window / 60_000)} minutes` : `${window} ms`;
    const name = (cmd[0] ?? "a program").replace(/^.*[\\/]/, "");
    stalled = new Stalled(
      `${name} made no progress for ${long}, so it was stopped. Check that the drive the file is on still answers, then try again.`,
    );
    for (const pid of pids.reverse()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone already.
      }
    }
    // One stuck in the system (a dead network drive) doesn't die: the job fails without it.
    // ponytail: a caller still reading its pipes waits for those; cancel them here if seen.
    await Promise.race([exited, Bun.sleep(5000)]);
    fail(stalled);
  };
  const timer = setInterval(
    () => {
      if (looking) return;
      looking = true;
      void look().finally(() => {
        looking = false;
      });
    },
    Math.max(10, window / LOOKS),
  );
  const ended = new Promise<number>((done, failed) => {
    fail = failed;
    void exited.then((code) => {
      clearInterval(timer);
      if (!stalled) done(code);
    }, failed);
  });
  // Not every caller waits for the end.
  ended.catch(() => {});
  Object.defineProperty(proc, "exited", { value: ended, configurable: true });
  return proc;
}
