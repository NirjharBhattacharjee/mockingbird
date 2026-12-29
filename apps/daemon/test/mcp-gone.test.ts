import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * An engine whose client has ended stops what it was doing (#1358), and one
 * whose client only closed its input still answers. Real processes: the test
 * starts a client, and the client starts the engine.
 */
const dir = mkdtempSync(join(tmpdir(), "mb-gone-"));
const started = new Set<number>();
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
afterAll(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, "SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});
const until = async (done: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await Bun.sleep(20);
  return done();
};
const pidIn = async (file: string) => {
  const read = () => (existsSync(file) ? Number(readFileSync(file, "utf8")) : 0);
  await until(() => read() > 0, 10_000);
  const pid = read();
  // Never 0, which would name the tests' own process group.
  if (!(pid > 0)) throw new Error(`no pid in ${file}`);
  started.add(pid);
  return pid;
};

const at = (...path: string[]) => JSON.stringify(join(import.meta.dir, "../../..", ...path));
/** An engine with one tool, which runs a program for as long as it's asked to. */
const ENGINE = join(dir, "engine.ts");
writeFileSync(
  ENGINE,
  `import { writeFileSync } from "node:fs";
import { serveTools } from ${at("apps/daemon/src/mcp/server.ts")};
import { spawn } from ${at("packages/motion/src/children.ts")};
const [, , name] = process.argv;
writeFileSync(name + "-engine", String(process.pid));
process.exit(await serveTools([{
  name: "work", description: "works", inputSchema: { type: "object" },
  run: async ({ seconds }) => {
    const wait = "await Bun.sleep(" + seconds * 1000 + ")";
    const program = spawn([process.execPath, "-e", wait], { stdout: "ignore" });
    writeFileSync(name + "-program", String(program.pid));
    if (await program.exited) throw new Error("stopped");
    writeFileSync(name + "-finished", "");
    return "worked";
  },
}]));`,
);
/** A client that asks for the work, closes the engine's input if told to, and prints what it hears. */
const CLIENT = join(dir, "client.ts");
writeFileSync(
  CLIENT,
  `import { spawn } from "node:child_process";
const [, , name, seconds, closes] = process.argv;
const stdio = ["pipe", "pipe", "inherit"];
const engine = spawn(process.execPath, [${JSON.stringify(ENGINE)}, name], { stdio });
engine.stdout.pipe(process.stdout);
const params = { name: "work", arguments: { seconds: Number(seconds) } };
const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
engine.stdin.write(JSON.stringify(call) + "\\n");
if (closes) engine.stdin.end();
engine.on("exit", (code) => process.exit(code));`,
);
const client = (name: string, seconds: number, closes: boolean) => {
  const file = join(dir, name);
  const cmd = [process.execPath, CLIENT, file, String(seconds), ...(closes ? ["closes"] : [])];
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
  started.add(proc.pid);
  return { proc, file };
};

for (const closes of [false, true]) {
  const when = closes ? "after it closed the engine's input" : "with a call running";
  test(`a client killed ${when} takes the engine and its program with it`, async () => {
    const { proc, file } = client(`killed-${closes}`, 60, closes);
    const engine = await pidIn(`${file}-engine`);
    const program = await pidIn(`${file}-program`);
    // Long enough to see that closing the input stops nothing by itself.
    await Bun.sleep(closes ? 1000 : 100);
    expect([alive(engine), alive(program)]).toEqual([true, true]);
    proc.kill("SIGKILL");
    await proc.exited;
    expect(await until(() => !alive(engine) && !alive(program), 10_000)).toBe(true);
    expect(existsSync(`${file}-finished`)).toBe(false);
  }, 30_000);
}

test("a client that only closed the engine's input gets its answer", async () => {
  const { proc, file } = client("answered", 2, true);
  const said = await new Response(proc.stdout).text();
  expect(JSON.parse(said)).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: "worked" }] },
  });
  expect(await proc.exited).toBe(0);
  expect(existsSync(`${file}-finished`)).toBe(true);
}, 30_000);
