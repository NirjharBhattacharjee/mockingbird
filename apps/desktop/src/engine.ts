import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { ENGINE_CLI } from "./root.ts";

/** The engine process and where it listens. */
export type Engine = {
  /** The page's address, token included. */
  url: string;
  /** Resolves when the process has exited, with its code. */
  exited: Promise<number | null>;
  /** The last lines the engine wrote to stderr, for an error dialog. */
  tail(): string;
  pid: number | undefined;
  /** True once stop() has been called, so an exit after it is expected. */
  stopping: boolean;
  /** Closes its stdin and asks it to quit; resolves once it's gone. */
  stop(): Promise<void>;
};

const START_TIMEOUT_MS = 30_000;
const TAIL_LINES = 15;

/**
 * Puts the installers' folders after the user's own PATH entries. An app started from the Finder
 * gets /usr/bin and little else (#872), and the engine inherits this to find ffmpeg and
 * whisper-server. `process.env.PATH` itself, because Windows calls the variable `Path` and a
 * spread copy of the environment would carry both.
 */
export function addToolDirs(env = process.env, user = homedir(), platform = process.platform) {
  const bin = join(env.MOCKINGBIRD_HOME || join(user, ".mockingbird"), "bin");
  let buns: string[] = [];
  try {
    buns = readdirSync(bin)
      .filter((name) => name.startsWith("bun-"))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  } catch {} // no installer has put a Bun there
  const own = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const extra = [
    join(user, ".bun", "bin"),
    join(user, ".local", "bin"),
    // On Windows these would name folders on whatever drive is current.
    ...(platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
    ...buns.map((name) => join(bin, name)),
  ];
  env.PATH = [...own, ...extra.filter((dir) => !own.includes(dir))].join(delimiter);
}

const version = (bun: string) =>
  execFileSync(bun, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
    killSignal: "SIGKILL", // one that ignores a polite stop can't hold up the start
    windowsHide: true,
  });

/** The first Bun on the PATH that can read bun.lock: 1.4 or newer, as the installers ask (#856). */
export function findBun(path = process.env.PATH ?? "", versionOf = version): string {
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  let old: string | undefined;
  let slow: string | undefined;
  for (const dir of path.split(delimiter)) {
    const bun = join(dir, exe);
    if (!dir || !existsSync(bun)) continue;
    try {
      const [major = 0, minor = 0] = versionOf(bun).split(".").map(Number);
      if (major > 1 || (major === 1 && minor >= 4)) return bun;
      old ??= bun;
    } catch (e) {
      // It didn't answer, or doesn't run; a later one may.
      if ((e as NodeJS.ErrnoException).code === "ETIMEDOUT") slow ??= bun;
    }
  }
  if (slow)
    throw new Error(`${slow} took too long to say its version. Try opening mockingbird again.`);
  throw new Error(
    old
      ? `mockingbird needs Bun 1.4.0 or newer, and ${old} is older.`
      : "Bun isn't installed, or isn't on the PATH.",
  );
}

/** MOCKINGBIRD_ENGINE, a JSON array of argv, replaces the command (the smoke test uses it). */
function command(repo: string, port: number): string[] {
  const override = process.env.MOCKINGBIRD_ENGINE;
  if (override) {
    const argv: unknown = JSON.parse(override);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string")) {
      throw new Error("MOCKINGBIRD_ENGINE must be a JSON array of strings.");
    }
    return argv;
  }
  return [findBun(), join(repo, ENGINE_CLI), "workspace", "--port", String(port), "--json"];
}

/** The page may only be on this computer; a wrong line from the engine must not point the window elsewhere. */
function pageUrl(line: string): string {
  const { url } = JSON.parse(line) as { url?: unknown };
  if (typeof url !== "string") throw new Error("no url in the engine's first line");
  const { protocol, hostname } = new URL(url);
  if (protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
    throw new Error(`the engine's address isn't on this computer: ${url.split("?")[0]}`);
  }
  return url;
}

/**
 * Starts the engine and waits for the line that says where it listens; any free `port` unless one
 * is given. Rejects with a sentence and the stderr tail.
 */
export function startEngine(repo: string, port = 0): Promise<Engine> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      addToolDirs();
      const [file, ...args] = command(repo, port);
      // stdin stays an open pipe, never written to: the engine quits when it closes.
      child = spawn(file as string, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      reject(new Error(e instanceof Error ? e.message : String(e)));
      return;
    }
    const lines: string[] = [];
    let partial = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      const parts = (partial + chunk).split("\n");
      partial = parts.pop() ?? "";
      lines.push(...parts);
      if (lines.length > TAIL_LINES) lines.splice(0, lines.length - TAIL_LINES);
    });
    child.stdin?.on("error", () => {});

    // "exit", not "close": a process the engine started can hold its pipes open after it's gone.
    const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
    const tail = () => [...lines, partial].filter(Boolean).slice(-TAIL_LINES).join("\n");
    const engine: Engine = { url: "", exited, tail, pid: child.pid, stopping: false, stop };
    async function stop() {
      engine.stopping = true;
      child.stdin?.end();
      // On Windows a kill is immediate, and the engine would never stop its agents.
      // Closing its stdin asks it to quit there, as it does everywhere.
      if (process.platform !== "win32") child.kill("SIGTERM");
      // The engine gives its agents five seconds to stop; after that it's taken down.
      const hard = setTimeout(() => child.kill("SIGKILL"), 6000);
      await exited;
      clearTimeout(hard);
    }
    const fail = (why: string) => {
      clearTimeout(timer);
      void stop();
      reject(new Error(`${why}\n\n${tail()}`.trim()));
    };
    const timer = setTimeout(() => fail("It didn't start within 30 seconds."), START_TIMEOUT_MS);

    child.once("error", (e) => fail(e.message));
    // Only while it's starting: an engine that stops later is the window's to report.
    let ready = false;
    void exited.then((code) => {
      if (!ready) fail(`It stopped before it was ready (exit code ${code}).`);
    });

    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      out += chunk;
      const end = out.indexOf("\n");
      if (end < 0) return;
      try {
        const url = pageUrl(out.slice(0, end));
        clearTimeout(timer);
        child.stdout?.removeAllListeners("data");
        child.stdout?.resume();
        engine.url = url;
        ready = true;
        resolve(engine);
      } catch (e) {
        fail(`It printed something unexpected: ${e instanceof Error ? e.message : e}`);
      }
    });
  });
}
