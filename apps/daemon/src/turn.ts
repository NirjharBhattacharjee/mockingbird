import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, truncateSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { callSignal } from "@mockingbird/motion/children";
import { tell } from "./mcp/call.ts";
import { mockingbirdHome } from "./runtime.ts";

/**
 * Heavy jobs take turns (#1360): renders, pages drawn in Chrome and speech heard, by every engine
 * on this computer together. Each thread has an engine of its own, and four of them rendering at
 * once took four times the memory of one.
 */

const GB = 1024 ** 3;
/** How many heavy jobs run at once: one with 16 GB, two with 24, four at most. */
export const places = (total = totalmem()) =>
  Math.max(1, Math.min(4, Math.round(total / GB / 8) - 1));

/** What a job that waits says. The workspace's server knows it by these words. */
export const WAITING = "Waiting for another video on this computer to finish";
/** What it says once it has its turn: its own progress can be a while. */
export const STARTED = "Started";
/** Why a job that may only wait so long wasn't started. */
export const BUSY =
  "Another video is being made on this computer, so this wasn't started. Try again when it's done.";

/** How often a job that waits looks for a place, and how often it says so, in ms. */
const LOOK = 250;
const SAY = 30_000;

/** Set in a job that has its place, or couldn't have one: what it starts mustn't wait for another. */
const placed = new AsyncLocalStorage<true>();

const codeOf = (error: unknown) => (error as { code?: string }).code ?? "";

/** A lock on `file`, which the system lets go of however this process ends. */
function lock(file: string): Database {
  const db = new Database(file);
  try {
    // Nothing is ever written, so there's no journal to leave beside it.
    db.run("PRAGMA journal_mode = MEMORY");
    db.run("BEGIN EXCLUSIVE");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** As `lock`, but undefined while another has it. A file that isn't a lock is made one. */
function free(file: string): Database | undefined {
  const attempt = () => {
    try {
      return lock(file);
    } catch (error) {
      if (["SQLITE_BUSY", "SQLITE_LOCKED"].includes(codeOf(error))) return undefined;
      throw error;
    }
  };
  try {
    return attempt();
  } catch (error) {
    if (!["SQLITE_NOTADB", "SQLITE_CORRUPT"].includes(codeOf(error))) throw error;
    // Emptied, not removed: another engine may have just done the same and hold it by now.
    truncateSync(file);
    return attempt();
  }
}

/** Throws where nothing can be locked: on some network drives every file looks taken, for ever. */
function checkLocks(dir: string) {
  const own = join(dir, `turn-${randomUUID()}.lock`);
  try {
    lock(own).close();
  } finally {
    try {
      rmSync(own, { force: true });
    } catch {
      // Windows can hold a file for a moment after it's closed. It's empty, and uninstall knows it.
    }
  }
}

/**
 * Waits for a place, for as long as it takes: going ahead after a while is what ran the memory
 * out, and one long render can hold a place for half an hour. Undefined when the places can't be
 * used at all (a home that can't be written to, say): then the job runs without one.
 */
async function take(): Promise<Database | undefined> {
  // Set by the workspace for its own short calls, whose page wouldn't wait.
  const limit = Number(process.env.MOCKINGBIRD_TURN_WAIT_MS || Number.POSITIVE_INFINITY);
  // And for its drafts, whose page may say already that they wait: told so when they never have to.
  const say = !!process.env.MOCKINGBIRD_TURN_SAY;
  const signal = callSignal();
  const began = performance.now();
  let said: number | undefined;
  for (;;) {
    signal?.throwIfAborted();
    try {
      const dir = join(mockingbirdHome(), "turns");
      mkdirSync(dir, { recursive: true });
      // Always from the first, so engines that count differently still share the low ones.
      for (let n = 0; n < places(); n++) {
        const got = free(join(dir, `turn-${n}.lock`));
        if (!got) continue;
        if (say || said !== undefined) tell(STARTED, false);
        return got;
      }
      if (said === undefined) checkLocks(dir);
    } catch (error) {
      console.error(`mockingbird: heavy jobs can't take turns, so this one just runs: ${error}`);
      return undefined;
    }
    const now = performance.now();
    if (now - began >= limit) throw new Error(BUSY);
    if (said === undefined || now - said >= SAY) {
      tell(WAITING, said === undefined);
      said = now;
    }
    await pause(LOOK, undefined, { signal });
  }
}

/**
 * Runs `run`, a heavy job, once there's a place for it, and gives the place back when it has
 * ended. A cancelled job keeps its place until it has cleaned up. A job inside another shares
 * its place, or it would wait for itself.
 *
 * Never call it while holding what a job with a place can wait for (`serially`, or a file being
 * copied in inspect/stream.ts): each would wait for the other for good.
 */
export async function withTurn<T>(run: () => Promise<T>): Promise<T> {
  if (placed.getStore()) return run();
  const place = await take();
  try {
    return await placed.run(true, run);
  } finally {
    place?.close();
  }
}
