import { dlopen, ptr } from "bun:ffi";
import { parseArgs } from "node:util";
import { LIBC } from "@mockingbird/privacy";
import { startServer } from "./server.ts";

const USAGE = `Usage: mockingbird workspace [--port <n>] [--json]

Serves the workspace on this computer, at 127.0.0.1, until you press Ctrl+C.

  --port <n>   the port to listen on (any free one unless given)
  --json       print {"url","port","token"} as one line, and stop when
               standard input closes (for the desktop app)`;

/**
 * Whether what started us had hang-ups ignored, as `nohup` does to keep a program running once
 * its terminal is gone. Asked of the system: Bun can't say, and a listener would undo it.
 */
function hangupIgnored(): boolean {
  if (!LIBC) return false; // Windows
  try {
    const { sigaction } = dlopen(LIBC, {
      sigaction: { args: ["int", "ptr", "ptr"], returns: "int" },
    }).symbols;
    // The handler comes first in `struct sigaction` on both, and SIG_IGN is 1. SIGHUP is 1 too.
    const now = new BigUint64Array(32);
    return sigaction(1, null, ptr(now)) === 0 && now[0] === 1n;
  } catch {
    return false; // a Linux with another libc
  }
}

/** `mockingbird workspace`: the workspace's server, until it's told to stop (#376). */
export async function main(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      port: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const port = values.port === undefined ? 0 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`${values.port} isn't a port.\n\n${USAGE}`);
    return 2;
  }
  const running = await startServer({ port, ownWindow: values.json === true });
  if (values.json) {
    // stdout carries this one line and nothing else: the desktop app reads it.
    process.stdout.write(
      `${JSON.stringify({ url: running.url, port: running.port, token: running.token })}\n`,
    );
  } else {
    console.log(`The workspace is open on this computer at ${running.url}`);
    console.log("Keep this running while you use it. Ctrl+C stops it.");
  }
  await new Promise<void>((done) => {
    process.once("SIGINT", done);
    process.once("SIGTERM", done);
    // The terminal window was closed (#961). `on`, as the system and the shell each send one,
    // and with no listener the second would end us while the render is still being stopped.
    if (!hangupIgnored()) process.on("SIGHUP", done);
    // The desktop app holds our stdin open; when it goes, so do we.
    if (values.json) {
      void (async () => {
        for await (const _ of Bun.stdin.stream());
        done();
      })().catch(() => done());
    }
  });
  await running.stop();
  return 0;
}
