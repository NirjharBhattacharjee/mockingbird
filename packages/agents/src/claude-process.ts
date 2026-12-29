import { spawn } from "node:child_process";
import type {
  Query,
  SDKMessage,
  SpawnedProcess,
  SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { kill, POSIX, watch } from "./jsonrpc.ts";

/** What the workspace uses of the SDK's `Query`. */
export type Running = AsyncGenerator<SDKMessage, void> & Pick<Query, "interrupt" | "close">;

/** How much of what Claude logged a failure carries, in characters: what the SDK keeps. */
const TAIL = 2048;

/** The SDK's words when Claude Code itself fails. Its other failures say what's wrong. */
const ENDED = /^Claude Code process (exited|terminated)/;

/** Logged by a Claude Code that doesn't know the flag the SDK hands tool servers over with. */
const OLD = "unknown option '--await-initialize'";

/**
 * One run of Claude Code, started here and not by the SDK (#1358), so that
 * it's watched as the other agents are: however the workspace ends, Claude and
 * what it started end too. The SDK still stops it as it does its own: it
 * closes Claude's input, then sends SIGTERM two seconds on, then SIGKILL.
 */
export function claudeProcess() {
  let log = "";
  let logged: Promise<void> = Promise.resolve();

  const start = ({ command, args, cwd, env, signal }: SpawnOptions): SpawnedProcess => {
    const child = spawn(command, args, {
      cwd,
      env,
      signal,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // A process group of its own, for `watch`.
      detached: POSIX,
    });
    logged = new Promise((done) => {
      child.stderr.once("close", done);
      child.stderr.once("error", done);
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      log = (log + text).slice(-TAIL);
    });
    // Not started: the SDK hears that from its own listener for "error".
    const { pid } = child;
    if (pid === undefined) return child;
    const watched = watch(pid);
    child.once("exit", () => watched?.over());
    if (POSIX) return child;
    // Windows has no group to end what Claude started with it.
    const alone = child.kill.bind(child);
    child.kill = (how) => {
      if (how !== "SIGKILL") return alone(how);
      kill({ pid, exitCode: child.exitCode, kill: () => void alone("SIGKILL") });
      return true;
    };
    return child;
  };

  /**
   * `query`, whose failure says what Claude logged, in the SDK's words. It does that only for
   * a process it started itself, and it's where Claude Code says that a
   * conversation is gone (#919).
   */
  const explained = (query: Query): Running => {
    const messages = async function* (): AsyncGenerator<SDKMessage, void> {
      try {
        yield* query;
      } catch (e) {
        const { message } = e as Error;
        if (!ENDED.test(message)) throw e;
        // A program Claude started can hold the pipe open, so not for long.
        await Promise.race([logged, Bun.sleep(200)]);
        const why = log.trim();
        if (!why) throw e;
        const old = why.includes(OLD) ? " Update Claude Code, then try again." : "";
        throw new Error(`${message}.${old} stderr: ${why}`);
      }
    };
    return Object.assign(messages(), {
      interrupt: () => query.interrupt(),
      close: () => query.close(),
    });
  };

  return { start, explained };
}
