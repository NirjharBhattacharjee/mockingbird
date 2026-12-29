import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentEvent, claude } from "../src/index.ts";

/** Claude as a program the workspace starts and ends (#1358), with a stand-in for Claude Code. */

const FAKE = join(import.meta.dir, "fixtures", "claude-code.ts");
const dir = mkdtempSync(join(tmpdir(), "mb-claude-"));
const left = new Set<number>();
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
afterAll(() => {
  for (const pid of left) if (alive(pid)) process.kill(pid, "SIGKILL");
  delete process.env.FAKE_CLAUDE;
  rmSync(dir, { recursive: true, force: true });
});
const until = async (done: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await Bun.sleep(10);
  return done();
};
const pidIn = async (file: string) => {
  const read = () => (existsSync(file) ? Number(readFileSync(file, "utf8")) : 0);
  await until(() => read() > 0, 10_000);
  const pid = read();
  // Never 0, which would name the tests' own process group.
  if (!(pid > 0)) throw new Error(`no pid in ${file}`);
  left.add(pid);
  return pid;
};
const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const plan = (name: string, more: object = {}) => {
  const file = join(dir, name);
  process.env.FAKE_CLAUDE = JSON.stringify({ file, ...more });
  return file;
};
const servers = { mockingbird: { command: "nothing-starts-this" } };
const start = (resume?: string) => claude({ program: FAKE }).start({ dir, resume, servers });

for (const how of ["quits", "is killed"]) {
  test(`a workspace that ${how} mid-turn takes Claude and what it started with it`, async () => {
    // Deaf, so only the watcher can end it.
    const file = plan(how.replace(" ", "-"), { deaf: true });
    const code = `
      const { claude } = await import(${JSON.stringify(join(import.meta.dir, "../src/index.ts"))});
      const session = claude({ program: ${JSON.stringify(FAKE)} }).start({ dir: ${JSON.stringify(dir)} });
      (async () => { for await (const _ of session.send({ text: "hi" })); })();
      for await (const _ of console) process.exit(0);`;
    const workspace = Bun.spawn([process.execPath, "-e", code], {
      stdin: "pipe",
      env: { ...process.env }, // else it gets the one this test run started with
    });
    left.add(workspace.pid);
    const pids = [await pidIn(`${file}-claude`), await pidIn(`${file}-program`)];
    expect(pids.map(alive)).toEqual([true, true]);
    if (how === "quits") {
      workspace.stdin.write("quit\n");
      workspace.stdin.flush();
    } else workspace.kill(9);
    await workspace.exited;
    expect(await until(() => !pids.some(alive), 10_000)).toBe(true);
  }, 30_000);
}

test("stopping a turn asks Claude to stop, and nothing is left", async () => {
  const file = plan("stopped");
  const session = start();
  const events = all(session.send({ text: "hi" }));
  const pids = [await pidIn(`${file}-claude`), await pidIn(`${file}-program`)];
  const asked = () => (existsSync(`${file}-asked`) ? readFileSync(`${file}-asked`, "utf8") : "");
  expect(await until(() => asked().includes("initialize"), 10_000)).toBe(true);
  session.stop();
  expect((await events).at(-1)).toEqual({ type: "done", reason: "stopped" });
  expect(asked()).toContain("interrupt");
  expect(await until(() => !pids.some(alive), 10_000)).toBe(true);
}, 30_000);

test("stopping a Claude that hears nothing still ends it, and what it started", async () => {
  const file = plan("deaf", { deaf: true });
  const session = start();
  const events = all(session.send({ text: "hi" }));
  const pids = [await pidIn(`${file}-claude`), await pidIn(`${file}-program`)];
  session.stop();
  expect((await events).at(-1)).toEqual({ type: "done", reason: "stopped" });
  expect(await until(() => !pids.some(alive), 18_000)).toBe(true);
}, 40_000);

test("a failure says what Claude logged", async () => {
  plan("fails", { fails: "error: the disk is full" });
  expect((await all(start().send({ text: "hi" }))).at(-1)).toEqual({
    type: "done",
    reason: "failed",
    error: "Claude Code process exited with code 1. stderr: error: the disk is full",
  });
  plan("old", { fails: "error: unknown option '--await-initialize'" });
  expect((await all(start().send({ text: "hi" }))).at(-1)).toMatchObject({
    error: expect.stringContaining("Update Claude Code, then try again."),
  });
});

test("a conversation Claude logs as gone goes on as a new one (#919)", async () => {
  plan("lost", { lost: "No conversation found with session ID: s-old" });
  const events = await all(start("s-old").send({ text: "hi" }));
  expect(events.map((e) => e.type)).toEqual(["text", "session", "done"]);
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
});

test("the plugin's own engine is kept out of the turn", async () => {
  const file = plan("args", { fails: "stop here" });
  await all(start().send({ text: "hi" }));
  const args = JSON.parse(readFileSync(`${file}-args`, "utf8")) as string[];
  const settings = args[args.indexOf("--settings") + 1] as string;
  expect(JSON.parse(settings)).toEqual({
    deniedMcpServers: [{ serverName: "plugin:mockingbird:mockingbird" }],
  });
});
