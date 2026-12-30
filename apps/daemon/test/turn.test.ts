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
import { edit } from "@mockingbird/timeline";
import { telling } from "../src/mcp/call.ts";
import { Client } from "../src/mcp/client.ts";
import { handle } from "../src/mcp/server.ts";
import type { Tool } from "../src/mcp/types.ts";
import { sandboxed } from "../src/motion/run.ts";
import { render } from "../src/render/cut.ts";
import { matteFile } from "../src/render/matte-file.ts";
import { renderProject } from "../src/render/project.ts";
import { normalizeRecording } from "../src/screen/render.ts";
import { clipWords } from "../src/transcript/clips.ts";
import { transcribe } from "../src/transcript/transcribe.ts";
import { BUSY, places, STARTED, WAITING, withTurn } from "../src/turn.ts";
import { type callTool, ENDED, engineCalls, TOO_LONG } from "../src/workspace/engine.ts";
import { Refuse } from "../src/workspace/refuse.ts";
import { takePlaces } from "./turn-setup.ts";

/** Heavy jobs take turns, by every engine on the computer together (#1360). */

let home = "";
const saved = process.env.MOCKINGBIRD_HOME;
const cleanups: (() => unknown)[] = [];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "mb-turn-"));
  process.env.MOCKINGBIRD_HOME = home;
});
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
  delete process.env.MOCKINGBIRD_TURN_WAIT_MS;
  delete process.env.MOCKINGBIRD_TURN_SAY;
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
  // Its own progress can be a while, so what's shown of it mustn't go on saying that it waits.
  expect(said).toEqual([WAITING, STARTED]);
  second.end();
  await Promise.all([first.done, second.done]);
  // Nothing beside the locks, which uninstall knows by name.
  expect(readdirSync(join(home, "turns")).filter((f) => !/^turn-\d\.lock$/.test(f))).toEqual([]);
});

test("one with its place at once says nothing, but for a draft of the workspace's, which says it has it", async () => {
  const said: string[] = [];
  const run = () =>
    telling(
      (text) => said.push(text),
      () => withTurn(async () => "made"),
    );
  await run();
  expect(said).toEqual([]);
  process.env.MOCKINGBIRD_TURN_SAY = "1";
  await run();
  expect(said).toEqual([STARTED]);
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
  // Set to nothing, it's no limit.
  process.env.MOCKINGBIRD_TURN_WAIT_MS = "";
  const waits = withTurn(async () => "drawn");
  await Bun.sleep(50);
  free();
  expect(await waits).toBe("drawn");
});

test("a killed engine's place is free at once", async () => {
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
  cleanups.push(() => {
    holder.kill("SIGKILL");
    return holder.exited; // Windows keeps its files until it has
  });
  await holder.stdout.getReader().read();
  const next = job();
  await Bun.sleep(300);
  expect(next.started).toBe(false);
  holder.kill("SIGKILL");
  const killed = performance.now();
  await until(() => next.started);
  expect(performance.now() - killed).toBeLessThan(2000);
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
    { total: undefined, message: STARTED },
    { total: 1, message: undefined },
    { total: 1, message: undefined },
  ]);
  expect(sent.map((p) => p.progress)).toEqual([0, 1e-6, 2e-6, 0.001, 0.5]);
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

type Started = Parameters<typeof callTool>[0];

/** Asks an engine that's made up: `answer` is told how it was started, and gives what it says. */
const ask = (
  limits: { limitMs?: number; waitMs?: number },
  answer: (o: Started) => Promise<string>,
) => {
  const start = (o: Started) => {
    let end = () => {};
    const stopped = new Promise<never>((_, reject) => {
      end = () => reject(new Error(ENDED));
    });
    return { done: Promise.race([answer(o), stopped]), stop: async () => end() };
  };
  const what = { engine: { command: "none" }, dir: home, name: "render", args: {} };
  return engineCalls(start).ask({ ...what, ...limits });
};

test("the workspace's short calls wait half their time for a turn, 30 s at most; others for ever", async () => {
  const wait = async (o: Started) => o.env?.MOCKINGBIRD_TURN_WAIT_MS ?? "no limit";
  expect(await ask({ limitMs: 120_000 }, wait)).toBe("30000");
  expect(await ask({ limitMs: 20_000 }, wait)).toBe("10000");
  expect(await ask({ waitMs: 5000 }, wait)).toBe("5000");
  expect(await ask({}, wait)).toBe("no limit");
});

test("what a short call waits for its turn doesn't come out of its own time, which still ends", async () => {
  /** It waits this many times, and answers `after` ms from its start, or never. */
  const slow = (waits: number, after?: number) => async (o: Started) => {
    for (let i = 0; i < waits; i++) {
      o.progress?.waiting?.(true);
      o.progress?.waiting?.(false);
    }
    await (after === undefined ? new Promise(() => {}) : Bun.sleep(after));
    return "made";
  };
  // 400 ms of its own, and 200 more for each wait.
  const began = performance.now();
  const late = ask({ limitMs: 400 }, slow(1)).catch((e: Error) => [
    e.message,
    performance.now() - began,
  ]);
  expect(
    await Promise.all([ask({ limitMs: 400 }, slow(1, 500)), ask({ limitMs: 400 }, slow(2, 700))]),
  ).toEqual(["made", "made"]);
  const [said, ms] = await late;
  expect(said).toBe(TOO_LONG);
  expect(ms).toBeGreaterThan(590);
});

test("a short call that had no turn says so in words for the user", async () => {
  const none = await ask({ limitMs: 400 }, () => Promise.reject(new Error(BUSY))).catch((e) => e);
  expect(none).toBeInstanceOf(Refuse);
  expect(none).toMatchObject({ status: 503, message: BUSY });
});

const TALK = join(import.meta.dir, "../../../bench/fixtures/clip.mp4");
const say = () => {};
/** Every heavy job there is, but hearing a project's words, which heard-words.test.ts has. */
const HEAVY: Record<string, () => Promise<unknown>> = {
  "a cut": () => render(TALK, [{ from: 0, to: 1 }], {}),
  "a project": () => {
    const project = join(home, "project.json");
    edit(project, [{ op: "add", type: "clip", path: TALK, from: 0, to: 1 }]);
    return renderProject(project, say, undefined, true);
  },
  "a page": () => sandboxed({}, "the page"),
  "a screen recording": () =>
    normalizeRecording({ video: true, audio: false, seconds: 1 }, TALK, {
      out: join(home, "screen.mp4"),
    }),
  "a matte": () => matteFile(TALK, { from: 0, to: 1, out: join(home, "talk-matte.mp4") }),
  "a clip's words": () => clipWords(TALK, [], say),
  // Refused before it's decoded, as there's no sound in it: 8 hours of sound are 920 MB.
  "a transcription": () => {
    const file = join(home, "talk.wav");
    writeFileSync(file, "no sound in here");
    return transcribe(file, say);
  },
};
for (const [name, start] of Object.entries(HEAVY)) {
  test.skipIf(name === "a matte" && !Bun.which("ffprobe"))(`${name} takes a turn`, async () => {
    cleanups.push(takePlaces(home));
    process.env.MOCKINGBIRD_TURN_WAIT_MS = "1";
    await expect(start()).rejects.toThrow(BUSY);
  });
}
