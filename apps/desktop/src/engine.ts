import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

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

/** An app started from the Finder has a short PATH, so ~/.bun/bin is tried too. */
function findBun(): string {
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".bun", "bin")];
  for (const dir of dirs) if (dir && existsSync(join(dir, exe))) return join(dir, exe);
  throw new Error("Bun isn't installed, or isn't on the PATH.");
}

/** MOCKINGBIRD_ENGINE, a JSON array of argv, replaces the command (the smoke test uses it). */
function command(repo: string): string[] {
  const override = process.env.MOCKINGBIRD_ENGINE;
  if (override) {
    const argv: unknown = JSON.parse(override);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string")) {
      throw new Error("MOCKINGBIRD_ENGINE must be a JSON array of strings.");
    }
    return argv;
  }
  return [
    findBun(),
    join(repo, "apps", "daemon", "src", "cli.ts"),
    "workspace",
    "--port",
    "0",
    "--json",
  ];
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

/** Starts the engine and waits for the line that says where it listens. Rejects with a sentence and the stderr tail. */
export function startEngine(repo: string): Promise<Engine> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      const [file, ...args] = command(repo);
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
