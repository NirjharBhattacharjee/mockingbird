import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable } from "@mockingbird/motion/children";
import { telling } from "../src/mcp/call.ts";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import type { Tool } from "../src/mcp/types.ts";
import { transcribe } from "../src/transcript/transcribe.ts";
import { BUSY, places, WAITING, withTurn } from "../src/turn.ts";
import { engineCalls, TOO_LONG } from "../src/workspace/engine.ts";
import { takePlaces } from "./turn-setup.ts";

/** Heavy jobs take turns, by every engine on the computer together (#1360). */

let home = "";
const saved = process.env.MOCKINGBIRD_HOME;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "mb-turn-"));
  process.env.MOCKINGBIRD_HOME = home;
});
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
  delete process.env.MOCKINGBIRD_TURN_WAIT_MS;
  if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
  else process.env.MOCKINGBIRD_HOME = saved;
  rmSync(home, { recursive: true, force: true });
});
/** Leaves one place in the home, however much memory this computer has. */
const onePlace = () => cleanups.push(takePlaces(home, 1));

/** A job that runs until `end`. */
function job(run = withTurn) {
  const state = { started: false, end: () => {}, done: Promise.resolve() };
  const ended = new Promise<void>((r) => {
    state.end = r;
  });
  state.done = run(async () => {
    state.started = true;
    await ended;
  });
  return state;
}
async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

test("how many run at once follows the computer's memory", () => {
  const sizes = [4, 8, 16, 18, 24, 32, 36, 40, 64, 192];
  expect(sizes.map((gb) => places(gb * 1024 ** 3))).toEqual([1, 1, 1, 1, 2, 3, 4, 4, 4, 4]);
});

test("a second job waits for the first to end, and says so once", async () => {
  onePlace();
  const first = job();
  await until(() => first.started);
  const said: string[] = [];
  const second = job((run) =>
    telling(
      (text) => said.push(text),
      () => withTurn(run),
    ),
  );
  await Bun.sleep(600);
  expect(second.started).toBe(false);
  expect(said).toEqual([WAITING]);
  first.end();
  await until(() => second.started, 1000);
  second.end();
  await Promise.all([first.done, second.done]);
  // Nothing beside the locks, which uninstall knows by name.
  expect(readdirSync(join(home, "turns")).filter((f) => !/^turn-\d\.lock$/.test(f))).toEqual([]);
});

test("a job inside a job has its place already, and one that fails gives it back", async () => {
  onePlace();
  const inner = withTurn(async () => {
    await Bun.sleep(1);
    return await withTurn(async () => "drawn");
  });
  expect(await inner).toBe("drawn");
  await expect(withTurn(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(await withTurn(async () => "after")).toBe("after");
});

test("a cancelled job that waits ends at once, and one that runs keeps its place until it has", async () => {
  onePlace();
  const [a, b] = [new AbortController(), new AbortController()];
  const first = job((run) => cancellable(a.signal, () => withTurn(run)));
  await until(() => first.started);
  const waits = job((run) => cancellable(b.signal, () => withTurn(run)));
  const failed = waits.done.catch((error: Error) => error.name);
  await Bun.sleep(50);
  const asked = performance.now();
  b.abort();
  expect(await failed).toBe("AbortError");
  expect(performance.now() - asked).toBeLessThan(100);
  expect(waits.started).toBe(false);
  a.abort();
  const next = job();
  await Bun.sleep(400);
  expect(next.started).toBe(false); // the first is still cleaning up
  first.end();
  await until(() => next.started, 1000);
  next.end();
  await next.done;
});

test("one that may only wait so long isn't started, and says to try again", async () => {
  const free = takePlaces(home);
  cleanups.push(free);
  process.env.MOCKINGBIRD_TURN_WAIT_MS = "300";
  const asked = performance.now();
  await expect(withTurn(async () => "drawn")).rejects.toThrow(BUSY);
  expect(performance.now() - asked).toBeGreaterThan(290);
  free();
  expect(await withTurn(async () => "drawn")).toBe("drawn");
});

test("a killed engine's place is free within a second", async () => {
  onePlace();
  const turn = JSON.stringify(join(import.meta.dir, "../src/turn.ts"));
  const script = join(home, "holder.ts");
  writeFileSync(
    script,
    `import { withTurn } from ${turn};
    await withTurn(async () => { console.log("held"); await Bun.sleep(60_000); });`,
  );
  const env = { ...process.env, MOCKINGBIRD_HOME: home };
  const holder = Bun.spawn([process.execPath, script], { env, stdout: "pipe" });
  cleanups.push(() => holder.kill("SIGKILL"));
  await holder.stdout.getReader().read();
  const next = job();
  await Bun.sleep(300);
  expect(next.started).toBe(false);
  holder.kill("SIGKILL");
  const killed = performance.now();
  await until(() => next.started);
  expect(performance.now() - killed).toBeLessThan(1000);
  next.end();
  await next.done;
});

test("a file that isn't a lock is made one, and still takes turns", async () => {
  onePlace();
  const file = join(home, "turns", "turn-0.lock");
  writeFileSync(file, "garbage ".repeat(1000));
  const first = job();
  await until(() => first.started);
  expect(readFileSync(file, "utf8")).toBe("");
  const second = job();
  await Bun.sleep(400);
  expect(second.started).toBe(false);
  first.end();
  await until(() => second.started, 1000);
  second.end();
  await second.done;
});

test("where no turns can be taken, jobs just run", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    writeFileSync(join(home, "turns"), "a file");
    expect(await withTurn(() => withTurn(async () => "drawn"))).toBe("drawn");
    // Said once, not by the job inside too.
    expect(log).toHaveBeenCalledTimes(1);
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    process.env.MOCKINGBIRD_HOME = join(home, "read-only");
    mkdirSync(join(home, "read-only"));
    chmodSync(join(home, "read-only"), 0o555);
    expect(await withTurn(async () => "drawn")).toBe("drawn");
  } finally {
    log.mockRestore();
  }
});

/** Calls a tool that does `run`, with a progressToken unless `silent`: what the client was sent. */
async function called(run: Tool["run"], silent = false) {
  const sent: { params: { progress: number; total?: number; message?: string } }[] = [];
  const tool = { name: "work", description: "", inputSchema: {}, run };
  const _meta = silent ? undefined : { progressToken: "t" };
  const params = { name: "work", arguments: {}, _meta };
  const send = (m: object) => sent.push(m as (typeof sent)[number]);
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params } as const;
  const reply = await handle(message, [tool], [], send, new Client(send));
  return { reply, sent: sent.map((m) => m.params) };
}

test("the client hears that its call waits, and then how far it is, only ever further on", async () => {
  const free = takePlaces(home);
  cleanups.push(free);
  setTimeout(free, 300);
  const { reply, sent } = await called(async (_, call) => {
    call?.progress(0, 1);
    return await withTurn(async () => {
      for (const f of [0, 0.001, 0.5]) call?.progress(f, 1);
      return "made";
    });
  });
  expect(reply).toMatchObject({ result: { content: [{ text: "made" }] } });
  expect(sent.map(({ total, message }) => ({ total, message }))).toEqual([
    { total: 1, message: undefined },
    // No total: it's no share of the work.
    { total: undefined, message: WAITING },
    { total: 1, message: undefined },
    { total: 1, message: undefined },
  ]);
  expect(sent.map((p) => p.progress)).toEqual([0, 1e-6, 0.001, 0.5]);
});

test("a call with no progressToken is sent nothing, and the wait is logged once", async () => {
  const free = takePlaces(home);
  cleanups.push(free);
  setTimeout(free, 300);
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { sent } = await called(() => withTurn(async () => "made"), true);
    expect(sent).toEqual([]);
    expect(log.mock.calls).toEqual([[`mcp: ${WAITING}`]]);
  } finally {
    log.mockRestore();
  }
});

/** Asks a stand-in engine that says how long it may wait. With `after`, it waits that long for its turn first, in ms. */
function asking() {
  const engine = join(home, "engine.ts");
  writeFileSync(
    engine,
    `const say = (m) => console.log(JSON.stringify({ jsonrpc: "2.0", ...m }));
    for await (const line of console) {
      const { id, method, params } = JSON.parse(line);
      if (method === "initialize") say({ id, result: {} });
      if (method !== "tools/call") continue;
      const { after } = params.arguments;
      const about = { ...params._meta, progress: 1e-6, message: ${JSON.stringify(WAITING)} };
      if (after) say({ method: "notifications/progress", params: about });
      await Bun.sleep(after ?? 0);
      const text = process.env.MOCKINGBIRD_TURN_WAIT_MS ?? "no limit";
      say({ id, result: { content: [{ type: "text", text }] } });
    }`,
  );
  const calls = engineCalls();
  cleanups.push(() => void calls.close());
  return (limitMs?: number, after?: number) =>
    calls.ask({
      ...{ engine: { command: process.execPath, args: [engine] }, dir: home },
      ...{ name: "render", args: { after }, limitMs },
    });
}

test("the workspace's short calls wait half their time for a turn, 30 s at most; others for ever", async () => {
  const ask = asking();
  expect(await Promise.all([ask(120_000), ask(20_000), ask()])).toEqual([
    "30000",
    "10000",
    "no limit",
  ]);
});

test("what a short call waits for its turn doesn't come out of its own time, which still ends", async () => {
  const ask = asking();
  const [slow, stuck] = await Promise.allSettled([ask(2000, 2200), ask(300, 60_000)]);
  expect(slow).toEqual({ status: "fulfilled", value: "1000" });
  expect(stuck).toMatchObject({ status: "rejected", reason: { message: TOO_LONG } });
});

test("a transcription that waits has decoded nothing yet: 8 hours of sound are 920 MB", async () => {
  cleanups.push(takePlaces(home));
  process.env.MOCKINGBIRD_TURN_WAIT_MS = "1";
  const file = join(home, "talk.wav");
  writeFileSync(file, "no sound in here");
  await expect(transcribe(file, () => {})).rejects.toThrow(BUSY);
});
