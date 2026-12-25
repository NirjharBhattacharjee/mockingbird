import { parseArgs } from "node:util";
import { startServer } from "./server.ts";

const USAGE = `Usage: mockingbird workspace [--port <n>] [--json]

Serves the workspace on this computer, at 127.0.0.1, until you press Ctrl+C.

  --port <n>   the port to listen on (any free one unless given)
  --json       print {"url","port","token"} as one line, and stop when
               standard input closes (for the desktop app)`;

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
  const running = await startServer({ port });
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
    process.on("SIGHUP", done);
    // The desktop app holds our stdin open; when it goes, so do we.
    if (values.json) {
      (async () => {
        for await (const _ of Bun.stdin.stream());
        done();
      })();
    }
  });
  await running.stop();
  return 0;
}
