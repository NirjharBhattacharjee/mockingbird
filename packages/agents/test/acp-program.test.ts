import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { acp } from "../src/acp.ts";
import type { AgentEvent } from "../src/index.ts";

/** What the driver does with the agent's program: late playback (#920), and ending all of it (#959). */

const FAKE = join(import.meta.dir, "fixtures", "acp-agent.ts");
const dir = mkdtempSync(join(tmpdir(), "mb-agents-"));
const left = new Set<number>();
afterAll(() => {
  for (const pid of left) if (alive(pid)) process.kill(pid, "SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

const start = (flag: string, resume?: string, wait?: number) =>
  acp({ id: "fake", name: "Fake", command: process.execPath, args: [FAKE, flag], wait }).start({
    dir: import.meta.dir,
    resume,
  });
const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const said = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "text" ? e.delta : "")).join("");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (done: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await Bun.sleep(10);
  return done();
};
/** The hanging child's pid, once it has written it. */
const pidIn = async (file: string) => {
  const read = () => (existsSync(file) ? Number(readFileSync(file, "utf8")) : 0);
  await until(() => read() > 0, 10_000);
  const pid = read();
  // Never 0, which would name the tests' own process group.
  if (!(pid > 0)) throw new Error(`no pid in ${file}`);
  left.add(pid);
  return pid;
};

test("a conversation played back after the load has answered isn't part of the new reply", async () => {
  const events = await all(start("--late", "ses_old").send({ text: "echo" }));
  expect(said(events)).not.toContain("an old answer");
  expect(events.filter((e) => e.type === "tool")).toEqual([]);
  expect(JSON.parse(said(events)).text).toBe("echo");
});

test("an agent that keeps sending something else after a load gets the message", async () => {
  const events = await all(start("--chatty", "ses_old").send({ text: "echo" }));
  expect(JSON.parse(said(events)).text).toBe("echo");
});

test("a playback that never ends holds the message only up to the limit", async () => {
  const at = performance.now();
  const events = await all(start("--endless", "ses_old", 400).send({ text: "echo" }));
  const ms = performance.now() - at;
  expect(ms).toBeGreaterThan(400);
  expect(ms).toBeLessThan(7_000); // left to its own limit, playback waits 10 s
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
  // The rest of a message that had begun before the limit is still known for an old one.
  expect(JSON.parse(said(events)).text).toBe("echo");
});

test("stopping works while the conversation is still being played back", async () => {
  const session = start("--endless", "ses_old");
  const events = all(session.send({ text: "echo" }));
  let over = false;
  events.then(() => {
    over = true;
  });
  await Bun.sleep(1000);
  expect(over).toBe(false);
  const at = performance.now();
  session.stop();
  expect(await events).toEqual([
    { type: "session", id: "ses_old" },
    { type: "done", reason: "stopped" },
  ]);
  expect(performance.now() - at).toBeLessThan(1500);
});

test("stopping an agent that runs as parent and child ends both, and nothing of ours", async () => {
  const file = join(dir, "stopped");
  const session = start(`--parent=${file}`);
  const events = all(session.send({ text: "hi" }));
  const pid = await pidIn(file);
  expect(alive(pid)).toBe(true);
  // A program of the engine's own, in the engine's process group.
  const ours = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
  left.add(ours.pid);
  session.stop();
  expect((await events).at(-1)).toEqual({ type: "done", reason: "stopped" });
  expect(await until(() => !alive(pid), 6000)).toBe(true);
  expect(alive(ours.pid)).toBe(true);
  ours.kill(9);
}, 20_000);

for (const how of ["quits", "is killed"]) {
  test(`an engine that ${how} still ends the agent it started, and its child`, async () => {
    const file = join(dir, how.replace(" ", "-"));
    const code = `
      const { acp } = await import(${JSON.stringify(join(import.meta.dir, "..", "src", "acp.ts"))});
      const agent = acp({ id: "f", name: "F", command: process.execPath,
        args: [${JSON.stringify(FAKE)}, ${JSON.stringify(`--parent=${file}`)}] });
      const session = agent.start({ dir: ${JSON.stringify(import.meta.dir)} });
      (async () => { for await (const _ of session.send({ text: "hi" })); })();
      for await (const _ of console) { session.close(); process.exit(0); }`;
    const engine = Bun.spawn([process.execPath, "-e", code], { stdin: "pipe" });
    const pid = await pidIn(file);
    expect(alive(pid)).toBe(true);
    if (how === "quits") {
      engine.stdin.write("quit\n");
      engine.stdin.flush();
    } else engine.kill(9);
    await engine.exited;
    expect(await until(() => !alive(pid), 8000)).toBe(true);
  }, 25_000);
}

test("the agent's program starts with the PATH it's given (#1399)", async () => {
  const path = `${dir}${delimiter}${process.env.PATH}`;
  const agent = acp({ id: "fake", name: "Fake", command: process.execPath, args: [FAKE] });
  const events = await all(agent.start({ dir: import.meta.dir, path }).send({ text: "echo" }));
  expect(JSON.parse(said(events)).path).toBe(path);
});
