import { expect, test } from "bun:test";
import { join } from "node:path";
import { codex } from "../src/codex.ts";
import { codexTool } from "../src/codex-items.ts";
import type { AgentEvent, Answer, Session, StartOptions } from "../src/index.ts";

/** The stand-in app-server, started as a real program: see its file for the turns it plays. */
const FAKE = join(import.meta.dir, "fixtures", "codex-app-server.ts");
const start = (o: Partial<StartOptions> = {}) =>
  codex({ command: process.execPath, args: [FAKE] }).start({ dir: import.meta.dir, ...o });

const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const kinds = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "tool" ? `tool ${e.name} ${e.state}` : e.type));
const said = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "text" ? e.delta : "")).join("");
const echo = async (session: Session, text = "echo") => {
  const events = await all(session.send({ text }));
  return { events, ...JSON.parse(said(events)) } as {
    events: AgentEvent[];
    started: Record<string, unknown>;
    resumed: boolean;
    initialized: boolean;
    turns: number;
    pid: number;
    text: string;
  };
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async (pid: number) => {
  for (let i = 0; i < 400 && alive(pid); i++) await Bun.sleep(10);
  return !alive(pid);
};

test("a recorded turn becomes the events every agent gives, and odd lines are shrugged off", async () => {
  const session = start();
  const events = await all(session.send({ text: "write the note" }));
  expect(kinds(events)).toEqual([
    "session",
    "tool command running",
    "tool command done",
    "tool mcp__mockingbird__status running",
    "tool mcp__mockingbird__status done",
    "text",
    "text",
    "done",
  ]);
  expect(events[0]).toEqual({ type: "session", id: "thr_new1" });
  expect(events[1]).toMatchObject({ input: { command: "/bin/zsh -lc 'printf ready > note.txt'" } });
  expect(events[4]).toMatchObject({ output: "ffmpeg ok" });
  expect(events[5]).toEqual({ type: "text", id: "msg_1", delta: "rea" });
  expect(said(events)).toBe("ready");
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
  session.close?.();
});

test("a new thread is given the folder, the tools, the model and the instructions; the program lasts the session", async () => {
  const session = start({
    instructions: "You are in mockingbird.",
    model: "gpt-6.3-astra",
    effort: "max",
    servers: { mockingbird: { command: "bun", args: ["cli.ts", "mcp"], env: { HOME_DIR: "/h" } } },
  });
  const first = await echo(session);
  expect(first.initialized).toBe(true);
  expect(first.started).toEqual({
    cwd: import.meta.dir,
    model: "gpt-6.3-astra",
    developerInstructions: "You are in mockingbird.",
    config: {
      "mcp_servers.mockingbird": {
        command: "bun",
        args: ["cli.ts", "mcp"],
        env: { HOME_DIR: "/h" },
        tool_timeout_sec: 86_400,
      },
    },
  });
  // The instructions go to the thread, not the message.
  expect(first.text).toBe("echo");
  const second = await echo(session, "echo again");
  expect(second).toMatchObject({ pid: first.pid, turns: 2 });
  session.close?.();
  expect(await gone(first.pid)).toBe(true);
});

test("a question is asked for each approval, and yes or no counts for that one time", async () => {
  const session = start();
  for (const allow of [true, false]) {
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text: "ask first" })) {
      events.push(e);
      if (e.type !== "question") continue;
      expect(e).toMatchObject({
        title: "Codex wants to use command",
        tool: "command",
        input: { command: "/bin/zsh -lc 'rm old.txt'", cwd: "/thread", reason: "Delete old.txt?" },
      });
      session.answer("nobody asked this", { allow: true }); // ignored
      session.answer(e.id, { allow });
    }
    expect(kinds(events)).toEqual([
      "session",
      "tool command running",
      "question",
      `tool command ${allow ? "done" : "failed"}`,
      "text",
      "text",
      "done",
    ]);
    // Never "acceptForSession", though the request offered a standing rule.
    expect(said(events)).toBe(allow ? "Got accept." : "Got decline.");
  }
  session.close?.();
});

test("mockingbird's look question reaches the user with its board, and the answer goes back", async () => {
  const session = start();
  for (const [text, allow, back] of [
    ["look", true, "Got accept {}."],
    ["look", false, "Got decline null."],
    // Codex couldn't tie this one to a turn: it's the running turn's.
    ["look unbound", true, "Got accept {}."],
  ] as const) {
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text })) {
      events.push(e);
      if (e.type !== "question") continue;
      expect(e).toMatchObject({
        title: "Approve the look 'calm' for this video?",
        tool: "",
        input: { look: "look-stem" },
      });
      session.answer(e.id, { allow });
    }
    expect(kinds(events)).toEqual([
      "session",
      "tool mcp__mockingbird__edit running",
      "question",
      `tool mcp__mockingbird__edit ${allow ? "done" : "failed"}`,
      "text",
      "text",
      "done",
    ]);
    expect(said(events)).toBe(back);
  }
  // A stop while it waits cancels it.
  const stopped: AgentEvent[] = [];
  for await (const e of session.send({ text: "look" })) {
    stopped.push(e);
    if (e.type === "question") session.stop();
  }
  expect(stopped.at(-1)).toEqual({ type: "done", reason: "stopped" });
  session.close?.();
});

test("Codex's own question is the choices card, and the label picked goes back by its id", async () => {
  const session = start();
  const replies: unknown[] = [];
  for (const allow of [true, false]) {
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text: "pick" })) {
      events.push(e);
      if (e.type !== "question") continue;
      expect(e).toMatchObject({
        tool: "AskUserQuestion",
        input: {
          questions: [
            {
              question: "How fast should it cut?",
              header: "Pace",
              options: [
                { label: "Fast", description: "Cuts every beat" },
                { label: "Calm", description: "Lets shots breathe" },
              ],
              multiSelect: false,
            },
          ],
        },
      });
      // As the workspace answers a choices card: the input, plus the picked label by question.
      session.answer(
        e.id,
        allow
          ? { allow, input: { ...e.input, answers: { "How fast should it cut?": "Calm" } } }
          : { allow },
      );
    }
    expect(kinds(events)).toEqual(["session", "question", "text", "text", "done"]);
    replies.push(JSON.parse(said(events)));
  }
  expect(replies).toEqual([{ answers: { pace: { answers: ["Calm"] } } }, { answers: {} }]);
  session.close?.();
});

test("a card put aside tells Codex so with the user's words, and a blank answer stays blank", async () => {
  const session = start();
  const reply = async (answer: (id: string) => Answer) => {
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text: "pick" })) {
      events.push(e);
      if (e.type === "question") session.answer(e.id, answer(e.id));
    }
    return JSON.parse(said(events));
  };
  const aside = "The user put the question aside.";
  expect(await reply(() => ({ allow: false, message: aside }))).toEqual({
    answers: { pace: { answers: [aside] } },
  });
  expect(await reply(() => ({ allow: false }))).toEqual({ answers: {} });
  expect(await reply(() => ({ allow: true, input: { answers: {} } }))).toEqual({
    answers: { pace: { answers: [] } },
  });
  session.close?.();
});

test("a question that asks for a secret isn't put to the user, and the conversation says so", async () => {
  const session = start();
  const events = await all(session.send({ text: "pick secret" }));
  expect(kinds(events)).toEqual(["session", "text", "text", "text", "done"]);
  const line = events[1] as Extract<AgentEvent, { type: "text" }>;
  expect(line.delta).toContain("asked for a secret");
  expect(line.delta).toContain("terminal");
  expect(JSON.parse(said(events.slice(2)))).toEqual({ answers: {} });
  session.close?.();
});

test("two questions with the same words, or none with an id, keep their own answers", async () => {
  const session = start();
  const events: AgentEvent[] = [];
  for await (const e of session.send({ text: "pick twice" })) {
    events.push(e);
    if (e.type !== "question") continue;
    const texts = (e.input.questions as { question: string }[]).map((q) => q.question);
    expect(texts).toEqual(["How fast should it cut?", "How fast should it cut? (2)"]);
    session.answer(e.id, {
      allow: true,
      input: {
        answers: { "How fast should it cut?": "Calm", "How fast should it cut? (2)": "Slow" },
      },
    });
  }
  expect(JSON.parse(said(events))).toEqual({
    answers: { pace: { answers: ["Calm"] }, question2: { answers: ["Slow"] } },
  });
  session.close?.();
});

test("a turn sent while one runs ends that one, and a stop before it doesn't end the program", async () => {
  const session = start();
  const first = session.send({ text: "wait" })[Symbol.asyncIterator]();
  while ((await first.next()).value?.type !== "text");
  session.stop();
  // Sent before the stopped turn has ended.
  const second = await echo(session);
  let last: AgentEvent | undefined;
  for (let r = await first.next(); !r.done; r = await first.next()) last = r.value;
  expect(last).toEqual({ type: "done", reason: "stopped" });
  expect(second.text).toBe("echo");
  // The stop's two seconds pass with the program still there for the next turn.
  await Bun.sleep(2200);
  expect((await echo(session)).pid).toBe(second.pid);
  session.close?.();
});

test("stop interrupts the turn, and a stop while a question waits cancels it", async () => {
  const session = start();
  const events: AgentEvent[] = [];
  for await (const e of session.send({ text: "wait" })) {
    events.push(e);
    if (e.type === "text") session.stop();
  }
  expect(events.at(-1)).toEqual({ type: "done", reason: "stopped" });
  const asked: AgentEvent[] = [];
  for await (const e of session.send({ text: "ask" })) {
    asked.push(e);
    if (e.type === "question") session.stop();
  }
  expect(kinds(asked).slice(-2)).toEqual(["tool command failed", "done"]);
  expect(asked.at(-1)).toEqual({ type: "done", reason: "stopped" });
  // The session goes on after a stop.
  expect(said(await all(session.send({ text: "write" })))).toBe("ready");
  session.close?.();
});

test("a resume carries the thread on, and a thread Codex no longer has starts a new one", async () => {
  const kept = await echo(start({ resume: "thr_saved" }));
  expect(kept.resumed).toBe(true);
  expect(kept.started).toMatchObject({
    threadId: "thr_saved",
    excludeTurns: true,
    cwd: import.meta.dir,
  });
  expect(kept.events[0]).toEqual({ type: "session", id: "thr_saved" });
  const lost = await echo(start({ resume: "thr_gone" }));
  expect(lost.resumed).toBe(false);
  expect(lost.events[0]).toEqual({ type: "session", id: "thr_new1" });
});

test("a resume that fails for another reason fails the turn and starts no new thread", async () => {
  const events = await all(start({ resume: "thr_broken" }).send({ text: "echo" }));
  expect(kinds(events)).toEqual(["done"]);
  expect(events[0]).toMatchObject({ type: "done", reason: "failed" });
  expect(JSON.stringify(events[0])).toContain("rollout file is corrupt");
});

test("a failed turn, a program that dies and one that isn't installed each end the turn saying so", async () => {
  const session = start({ resume: "thr_saved" });
  const failed = await all(session.send({ text: "fail" }));
  expect(failed.at(-1)).toEqual({
    type: "done",
    reason: "failed",
    error:
      "Codex ran into a problem and couldn't finish. It said: stream disconnected before completion",
  });
  const died = await all(session.send({ text: "die" }));
  expect(died.at(-1)).toMatchObject({ type: "done", reason: "failed" });
  expect((died.at(-1) as { error: string }).error).toContain("stopped before it finished");
  // The next turn starts the program again and resumes the thread.
  const again = await echo(session);
  expect(again.resumed).toBe(true);
  session.close?.();
  const missing = await all(
    codex({ command: "no-such-codex-here" }).start({ dir: "/" }).send({ text: "hi" }),
  );
  expect(missing).toEqual([
    {
      type: "done",
      reason: "failed",
      error: "Codex isn't installed on this computer. Install it, then try again.",
    },
  ]);
});

test("items that aren't tools are no events, and a declined edit is a failed tool", () => {
  for (const type of [
    "agentMessage",
    "reasoning",
    "plan",
    "enteredReviewMode",
    "subAgentActivity",
  ]) {
    expect(codexTool({ type, id: "m" })).toBeUndefined();
  }
  expect(
    codexTool({
      type: "fileChange",
      id: "f",
      status: "declined",
      changes: [{ path: "/a.txt", kind: "add", diff: "+x" }],
    }),
  ).toEqual({
    type: "tool",
    id: "f",
    name: "edit",
    state: "failed",
    input: { files: ["/a.txt"] },
    output: "+x",
  });
});

test("the other items the user should see are tools, and one with no status is done once completed", () => {
  const shown = (item: object, completed = false) => {
    const e = codexTool(item, completed);
    return e && `${e.name} ${e.state} ${JSON.stringify(e.input ?? null)}`;
  };
  expect(shown({ type: "webSearch", id: "w", query: "lut" })).toBe(
    'web search running {"query":"lut"}',
  );
  expect(shown({ type: "webSearch", id: "w", query: "lut" }, true)).toBe(
    'web search done {"query":"lut"}',
  );
  expect(shown({ type: "imageView", id: "i", path: "/a.png" }, true)).toBe(
    'view image done {"path":"/a.png"}',
  );
  expect(
    shown({
      type: "collabAgentToolCall",
      id: "c",
      tool: "spawnAgent",
      status: "interrupted",
      prompt: "p",
      model: null,
    }),
  ).toBe('Agent failed {"action":"spawnAgent","prompt":"p","model":null}');
  expect(shown({ type: "contextCompaction", id: "k" }, true)).toBe(
    "compact the conversation done null",
  );
  expect(
    codexTool({
      type: "imageGeneration",
      id: "g",
      status: "completed",
      revisedPrompt: "a cat",
      savedPath: "/c.png",
    }),
  ).toMatchObject({ name: "make an image", state: "done", output: "/c.png" });
});
