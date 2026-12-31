/**
 * JSON-RPC 2.0 with a program this one starts (#390): one message a line,
 * out on its stdin and back on its stdout. Whatever the program writes that
 * isn't a message for us is dropped, so a bad line can't end a turn.
 */

import type { StartOptions } from "./types.ts";

export type Obj = Record<string, unknown>;
/** `v` as an object, or an empty one when it isn't. */
export const obj = (v: unknown): Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {};
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
/** `v` as an array, or an empty one when it isn't. */
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The other side answered a request with an error. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** The program ended, so nothing more will be answered. */
export class Gone extends Error {}

export type Handlers = {
  /** A request from the program. What this resolves to is the answer; a rejection says we don't do that. */
  request(method: string, params: unknown): Promise<unknown>;
  /** A message from the program that wants no answer. */
  notify(method: string, params: unknown): void;
};

export type Peer = {
  /** Asks, and waits for the answer. Rejects with `RpcError`, or `Gone` if the program ends first. */
  request(method: string, params: unknown): Promise<unknown>;
  notify(method: string, params: unknown): void;
  /** Ends the program: its input closes, and it's killed if that isn't enough. Safe to call twice. */
  close(): void;
  /** Settles once the program has ended and every request still waiting has been rejected. */
  exited: Promise<void>;
};

/** A line longer than this is dropped, so a program that never ends its line can't fill memory. */
const MAX_LINE = 64 * 1024 * 1024;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const POSIX = process.platform !== "win32";

/**
 * Ends what's left of `pid`'s process group (#959) once the watcher's stdin
 * closes, which it also does however this process ends. Two seconds to leave,
 * then SIGTERM, so a tool server of the agent's can stop its own programs,
 * and SIGKILL four seconds on. It's a shell in a group of its own. Windows
 * needs none: Bun starts programs there in a job that ends with this one.
 */
export function watch(pid: number) {
  if (!POSIX) return;
  const group = 'read -r _; sleep 2; kill -s TERM -- "-$1" && sleep 4 && kill -s KILL -- "-$1"';
  try {
    const shell = Bun.spawn(["/bin/sh", "-c", group, "sh", String(pid)], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
    });
    return {
      /** Ends the group now, in the steps above. */
      end: () => void shell.stdin.end(),
      /** The program itself has ended: ends what it left running, if anything. */
      over() {
        try {
          process.kill(-pid, 0);
          shell.stdin.end(); // it left something running
        } catch {
          shell.kill(9); // nothing is left, and the pid can be another program's from now on
        }
      },
    };
  } catch {
    // No room for one more process: only the program itself is ended.
  }
}

/** Kills the program now, and on Windows what it started too: there's no group there for `watch`. */
export function kill(proc: Pick<Bun.Subprocess, "pid" | "exitCode" | "kill">) {
  if (POSIX || proc.exitCode !== null) return proc.kill(9);
  try {
    Bun.spawn(["taskkill", "/pid", String(proc.pid), "/T", "/F"], {
      stdio: ["ignore", "ignore", "ignore"],
      onExit: (_, code) => void (code && proc.kill(9)),
    });
  } catch {
    proc.kill(9);
  }
}

/** The environment an agent's program starts with, given each time or Bun keeps the one it began with. */
export const agentEnv = ({ path }: StartOptions) => ({
  ...process.env,
  ...(path && { PATH: path }),
});

/** Starts `cmd` in `cwd` and talks to it. Throws if it can't be started. */
export function connect(
  cmd: string[],
  cwd: string,
  on: Handlers,
  env: Record<string, string | undefined> = process.env,
): Peer {
  // What the program logs goes nowhere: it isn't written for the user.
  // It gets a process group of its own, so what it starts can be ended with it and we can't.
  const proc = Bun.spawn(cmd, {
    cwd,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    detached: POSIX,
  });
  const watcher = watch(proc.pid);
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let ids = 0;
  let gone = false;

  const write = (message: object) => {
    if (gone) return;
    // Its input can be closed, which shows at once or when a full pipe drains. Either way its
    // exit says so to whoever is waiting.
    const quiet = (v: unknown) => void Promise.resolve(v).catch(() => {});
    try {
      quiet(proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`));
      quiet(proc.stdin.flush());
    } catch {
      // Closed already.
    }
  };

  const line = (text: string) => {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (!isObject(m)) return;
    const id = m.id;
    const hasId = typeof id === "number" || typeof id === "string";
    if (typeof m.method === "string") {
      if (!hasId) {
        try {
          on.notify(m.method, m.params);
        } catch {
          // A message we couldn't use is the same as one we don't know.
        }
        return;
      }
      Promise.resolve()
        .then(() => on.request(m.method as string, m.params))
        .then(
          (result) => write({ id, result: result ?? null }),
          () => write({ id, error: { code: -32601, message: "Method not found" } }),
        );
      return;
    }
    // An answer. One to a request nobody made is dropped.
    const waiting = typeof id === "number" ? pending.get(id) : undefined;
    if (!waiting) return;
    pending.delete(id as number);
    if (isObject(m.error)) {
      const { code, message } = m.error;
      waiting.reject(
        new RpcError(
          typeof code === "number" ? code : 0,
          typeof message === "string" ? message : "",
        ),
      );
    } else waiting.resolve(m.result);
  };

  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of proc.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      let end = buffer.indexOf("\n");
      while (end >= 0) {
        const text = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (text) line(text);
        end = buffer.indexOf("\n");
      }
      if (buffer.length > MAX_LINE) buffer = "";
    }
  })().catch(() => {});

  const exited = proc.exited.then(async () => {
    watcher?.over();
    // Its last lines may still be on their way. A program it started can hold the pipe open, so not for long.
    await Promise.race([reading, Bun.sleep(200)]);
    gone = true;
    for (const waiting of pending.values()) waiting.reject(new Gone("The program ended."));
    pending.clear();
  });

  return {
    request(method, params) {
      if (gone) return Promise.reject(new Gone("The program ended."));
      const id = ++ids;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        write({ id, method, params });
      });
    },
    notify: (method, params) => write({ method, params }),
    exited,
    close() {
      try {
        proc.stdin.end();
      } catch {
        // Already closed.
      }
      watcher?.end();
      // Closing its input lets it save what it has and leave. One still there two seconds on is killed.
      setTimeout(() => kill(proc), 2000).unref();
    },
  };
}
