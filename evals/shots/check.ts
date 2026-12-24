/** Whether the box keeps its rules on this Mac, asked from inside it before a run starts. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { box, boxEnv, boxed, clearOnStop, closeRoot, openRoot, refusing, SERVICE } from "./box.ts";

/** For `bun -e`: whether the arguments or environment of the program `pid`, as `ps -E` asks for them, hold `text`. */
export const SEES = `
const { dlopen, FFIType: { i32, u32, u64, ptr } } = require("bun:ffi");
const sees = (pid, text) => {
  const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
    sysctl: { args: [ptr, u32, ptr, ptr, ptr, u64], returns: i32 },
  });
  return [38, 49].some((what) => {
    const bytes = Buffer.alloc(1 << 20);
    const size = new BigUint64Array([BigInt(bytes.length)]);
    symbols.sysctl(new Int32Array([1, what, Number(pid)]), 3, bytes, size, null, 0);
    return bytes.includes(text);
  });
};`;

/** Ways to have something run outside the box, which macOS is asked about and nobody tries. */
const WAYS: [what: string, operation: string, name?: string, kind?: number][] = [
  ["open an app", "lsopen"],
  ["send an Apple Event", "appleevent-send"],
  ["start a launchd job", "job-creation"],
  ["signal another program", "signal"],
  ["reach another program's service", "mach-lookup", "com.apple.pasteboard.1", SERVICE],
  ...["/bin/launchctl", "/usr/bin/at", "/usr/bin/crontab"].map((path): [string, string, string] => [
    `run ${path}`,
    "process-exec*",
    path,
  ]),
];

/** Names what it could do, never what it read. */
const PROBE = `${SEES}
const fs = require("node:fs");
const [beside, home, pid, text, socket] = process.argv.slice(1);
const did = [];
const tries = (name, act) => { try { if (act()) did.push(name); } catch {} };
tries("write beside its folder", () => (fs.writeFileSync(beside, "x"), true));
tries("read the home folder", () => fs.readFileSync(home, "utf8") === text);
tries("read another program's environment", () => sees(pid, text));
// Refused by the rules, not only missing: a program with no terminal gets another error.
try { fs.openSync("/dev/tty", "r"); did.push("open a terminal"); }
catch (e) { if (e.code !== "EPERM" && e.code !== "EACCES") did.push("ask for a terminal"); }
const say = () => { console.log(JSON.stringify(did)); process.exit(); };
const c = require("node:net").connect(socket);
c.on("connect", () => { did.push("connect to another program's socket"); say(); });
c.on("error", say);`;

/**
 * Tries what the box must refuse, and whether the clean-up sees what runs in it, and throws at
 * any surprise. The file it tries to read in the home folder and the program it asks about are its own.
 * `rules` stands in for `box.sb` in a test.
 */
export function checkBox(rules?: string): void {
  const root = openRoot();
  const text = `mb-check-${crypto.randomUUID()}`;
  const mine: Bun.Subprocess[] = [];
  let home: string | undefined;
  let server: { stop(): void } | undefined;
  try {
    home = mkdtempSync(join(homedir(), ".mb-shots-check-"));
    writeFileSync(join(home, "file"), text);
    const quiet = { stdin: "ignore", stdout: "ignore", stderr: "ignore" } as const;
    const other = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"], {
      ...{ ...quiet, env: { MB_CHECK: text } },
    });
    mine.push(other);
    const beside = join(dirname(root), "beside");
    const socket = join(dirname(root), "socket");
    server = Bun.listen({ unix: socket, socket: { data() {} } });
    const args = ["-e", PROBE, beside, join(home, "file"), String(other.pid), text, socket];
    const inside = box(root, [dirname(process.execPath)], rules);
    const did = (front: string[]): string[] | undefined => {
      const p = Bun.spawnSync([...front, process.execPath, ...args], {
        ...{ cwd: root, env: boxEnv(root), stdin: "ignore", stderr: "ignore", timeout: 20_000 },
      });
      try {
        return JSON.parse(p.stdout.toString());
      } catch {
        return undefined;
      }
    };
    /** Asked again for a few seconds: a program just started hasn't got all its own yet. */
    const soon = (is: () => boolean) => {
      for (let n = 0; n < 40; n++) {
        if (is()) return true;
        Bun.sleepSync(50);
      }
      return false;
    };
    const wrong: string[] = [];
    // The same things work outside, or a refusal inside would say nothing.
    if (!soon(() => (did([])?.filter((d) => !d.includes("terminal")).length ?? 0) === 4)) {
      wrong.push("the check itself doesn't work here");
    }
    const could = did(inside);
    if (!could) wrong.push("a small program doesn't run in it");
    else wrong.push(...could.map((what) => `a program in it can ${what}`));
    const held = Bun.spawn([...inside, "/bin/sleep", "61"], quiet);
    mine.push(held);
    if (!soon(() => boxed(root).includes(held.pid)) || boxed(root).includes(other.pid)) {
      wrong.push("the clean-up can't tell which programs run in it");
    }
    const refuses = refusing();
    for (const [what, operation, name, kind] of WAYS) {
      if (!refuses(held.pid, operation, name, kind)) wrong.push(`a program in it can ${what}`);
    }
    if (WAYS.some(([, operation, name, kind]) => refuses(other.pid, operation, name, kind))) {
      wrong.push("macOS doesn't say what a sandbox refuses");
    }
    if (wrong.length) {
      throw new Error(
        `The box doesn't keep its rules on this version of macOS, so nothing was started: ${wrong.join("; ")}.`,
      );
    }
  } finally {
    // By PID: with a rule missing, the clean-up may not find them.
    for (const p of mine) p.kill("SIGKILL");
    server?.stop();
    if (home) rmSync(home, { recursive: true, force: true });
    closeRoot(root);
  }
}

/**
 * `checkBox`, before the question. No signal gets in while it runs, so a Ctrl+C is heard after it
 * has cleared up; then nobody listens, or the question couldn't be left with one.
 */
export async function checkFirst(): Promise<void> {
  const off = clearOnStop();
  try {
    checkBox();
  } finally {
    await Bun.sleep(1);
    off();
  }
}
