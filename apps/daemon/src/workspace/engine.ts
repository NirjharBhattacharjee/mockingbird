import { spawn } from "node:child_process";
import type { ToolServer } from "@mockingbird/agents";
import { killTree } from "@mockingbird/motion/children";
import { BUSY, WAITING } from "../turn.ts";
import { Refuse } from "./refuse.ts";

/**
 * One call of an engine tool, made the way an agent makes it: over MCP on a
 * process of its own, started in the thread's folder (#384, #408). Drafts,
 * a video's words and a fixed word all go through here.
 */

/** Why a call failed when the engine ended without answering. */
export const ENDED = "The engine stopped before it answered.";

type Reply = {
  id?: number;
  method?: string;
  params?: { progressToken?: unknown; progress?: unknown; total?: unknown; message?: unknown };
  result?: { content?: { text?: string }[]; isError?: boolean };
  error?: { message?: string };
};

/** A call on its way. `done` has the tool's text, or rejects with it; `stop` kills it and waits. */
export type Call = { done: Promise<string>; stop(): Promise<void> };

export function callTool(o: {
  engine: ToolServer;
  /** The thread's folder, which the engine is started in. */
  dir: string;
  name: string;
  args: Record<string, unknown>;
  env?: Record<string, string>;
  /**
   * Hears how far along it is, 0 to 1, under its own token. `waiting` hears, whenever the engine
   * says anything of it, whether it still waits for its turn (#1360).
   */
  progress?: { token: string; on(fraction: number): void; waiting?(is: boolean): void };
}): Call {
  const posix = process.platform !== "win32";
  const child = spawn(o.engine.command, o.engine.args ?? [], {
    cwd: o.dir,
    env: { ...process.env, ...o.engine.env, ...o.env },
    stdio: ["pipe", "pipe", "ignore"],
    // A process group of its own, so its ffmpeg can be killed with it.
    detached: posix,
  });
  const exited = new Promise<void>((r) => {
    child.once("exit", () => r());
    child.once("error", () => r()); // it never started
  });

  /**
   * Kills the engine and its ffmpeg. On Windows it waits for taskkill, up to five seconds, so
   * neither still holds the thread's folder (#466); if taskkill fails, the engine alone is killed.
   */
  const kill = async () => {
    if (child.pid !== undefined) await killTree(child.pid, () => child.kill());
  };

  const done = new Promise<string>((resolve, reject) => {
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    const read = (m: Reply) => {
      const text = () => m.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
      if (m.method === "notifications/progress") {
        if (!o.progress || m.params?.progressToken !== o.progress.token) return;
        const { progress: at, total, message } = m.params;
        o.progress.waiting?.(message === WAITING);
        if (typeof at === "number" && typeof total === "number" && total > 0) {
          o.progress.on(at / total);
        }
      } else if (m.id === 1 && m.result) {
        send({ method: "notifications/initialized" });
        send({
          id: 2,
          method: "tools/call",
          params: {
            name: o.name,
            arguments: o.args,
            ...(o.progress && { _meta: { progressToken: o.progress.token } }),
          },
        });
      } else if (m.id === 2 && m.result && !m.result.isError) resolve(text());
      else if (m.id === 1 || m.id === 2) reject(new Error(text() || m.error?.message || ENDED));
    };
    let buffer = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        let m: Reply | null;
        try {
          m = JSON.parse(line);
        } catch {
          continue; // not the protocol's
        }
        if (typeof m === "object" && m !== null) read(m);
      }
    });
    child.once("error", () => reject(new Error(ENDED)));
    child.once("close", () => reject(new Error(ENDED)));
    child.stdin.on("error", () => {}); // it died mid-write; `close` says so
    // No elicitation capability: this client can't show the engine's questions, so it's never asked one.
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "mockingbird-workspace", version: "1" },
      },
    });
  });

  let stopped: Promise<void> | undefined;
  return {
    done,
    stop: () => {
      stopped ??= (async () => {
        // SIGTERM first, so the engine cancels its calls: each call's programs
        // are in a process group of their own (#729), out of reach of the
        // engine's. Then its group, in case it didn't end in time. Windows
        // has no SIGTERM, and taskkill /T reaches the whole tree.
        if (posix && child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
          await Promise.race([exited, Bun.sleep(3000)]);
        }
        await kill();
        await exited;
      })();
      return stopped;
    },
  };
}

/** Why a call failed when it ran out of its time limit. */
export const TOO_LONG = "The engine took too long, so it was stopped.";

/** Asks the engine one thing and gives its answer: the tool's text, or an error with it. */
export type AskEngine = (o: {
  engine: ToolServer;
  dir: string;
  name: string;
  args: Record<string, unknown>;
  /** Stops a call still unanswered after this long. Without it a call may run for ever. */
  limitMs?: number;
  /** The longest it waits for its turn (#1360): half of `limitMs` and 30 s at most, if not said. */
  waitMs?: number;
}) => Promise<string>;

/**
 * The engine asked by the workspace's own server: `close` stops every call
 * still on its way and waits for it, so none outlives the server. A page that
 * goes away leaves its call to finish, up to its `limitMs`.
 */
export function engineCalls(start = callTool): { ask: AskEngine; close(): Promise<void> } {
  const open = new Set<Call>();
  let closed = false;
  return {
    ask: async ({ limitMs, waitMs = limitMs && Math.min(30_000, limitMs / 2), ...o }) => {
      if (closed) throw new Error(ENDED);
      let late = false;
      let timer: Timer | undefined;
      let ends = performance.now();
      /** Gives the call `ms` more. */
      const allow = (ms: number) => {
        ends += ms;
        clearTimeout(timer);
        timer = setTimeout(() => {
          late = true;
          void call.stop();
        }, ends - performance.now());
      };
      // The page waits for this one, so it doesn't wait long for its turn (#1360): that's no
      // time run out, which is remembered, so the next ask tries again. Nor does what it waits
      // come out of its own time, or a slow picture would be taken for one that's too slow.
      const call = start({
        ...o,
        ...(waitMs && {
          env: { MOCKINGBIRD_TURN_WAIT_MS: String(waitMs) },
          progress: {
            token: "ask",
            on: () => {},
            waiting: (is) => is && limitMs && allow(waitMs),
          },
        }),
      });
      open.add(call);
      if (limitMs !== undefined) allow(limitMs);
      try {
        return await call.done;
      } catch (error) {
        if (late) throw new Error(TOO_LONG);
        // Said as it is: nothing is wrong with what the user asked for, and they can ask again.
        throw (error as Error).message === BUSY ? new Refuse(503, BUSY) : error;
      } finally {
        clearTimeout(timer);
        await call.stop();
        open.delete(call);
      }
    },
    async close() {
      closed = true;
      await Promise.all([...open].map((c) => c.stop()));
    },
  };
}
