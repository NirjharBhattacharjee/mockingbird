import { expect, test } from "bun:test";
import { join } from "node:path";
import { acp, acpEvents, seen } from "../src/acp.ts";
import type { AgentEvent, Session, StartOptions } from "../src/index.ts";

/** The stand-in agent, started as a real program: see its file for the turns it plays. */
const FAKE = join(import.meta.dir, "fixtures", "acp-agent.ts");
const fake = (...flags: string[]) =>
  acp({ id: "fake", name: "Fake", command: process.execPath, args: [FAKE, ...flags] });
const start = (o: Partial<StartOptions> = {}, ...flags: string[]) =>
  fake(...flags).start({ dir: import.meta.dir, ...o });

const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const kinds = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "tool" ? `tool ${e.name} ${e.state}` : e.type));
const said = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "text" ? e.delta : "")).join("");
/** What the stand-in says it was started with and sent, from an `echo` turn. */
const echo = async (session: Session, text = "echo") => {
  const events = await all(session.send({ text }));
  return { events, ...JSON.parse(said(events)) } as {
    events: AgentEvent[];
    started: { sessionId?: string; cwd: string; mcpServers: unknown[] };
    loaded: boolean;
    prompts: number;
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

test("a recorded turn becomes the same events every agent gives, and odd lines are shrugged off", async () => {
  const events = await all(start().send({ text: "write the note" }));
  expect(kinds(events)).toEqual([
    "session",
    "tool write running",
    "tool write running",
    "tool write done",
    "text",
    "done",
  ]);
  expect(events[0]).toEqual({ type: "session", id: "ses_new1" });
  // The tool keeps its first name, and its input comes once the agent has it.
  expect(events[2]).toMatchObject({ input: { filePath: "/thread/note.txt", content: "ready\n" } });
  expect(events[3]).toMatchObject({ output: "Wrote file successfully." });
  expect(said(events)).toBe("ready");
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
});

test("a new conversation is given the folder, the tools and the instructions, once", async () => {
  const session = start(
    {
      instructions: "You are in mockingbird.",
      servers: {
        mockingbird: { command: "bun", args: ["cli.ts", "mcp"], env: { HOME_DIR: "/h" } },
      },
    },
    "--no-load",
  );
  const first = await echo(session);
  expect(first.started).toEqual({
    cwd: import.meta.dir,
    mcpServers: [
      {
        name: "mockingbird",
        command: "bun",
        args: ["cli.ts", "mcp"],
        env: [{ name: "HOME_DIR", value: "/h" }],
      },
    ],
  });
  expect(first.text).toBe("You are in mockingbird.\n\necho");
  // An agent that can't load keeps its program, and with it the conversation, between turns.
  expect(alive(first.pid)).toBe(true);
  const files = ["/a/logo.png"];
  const events = await all(session.send({ text: "echo again", files }));
  const second = JSON.parse(said(events));
  expect(second).toMatchObject({ pid: first.pid, prompts: 2 });
  expect(second.text).toBe("echo again\n\nAttached files:\n- /a/logo.png");
  session.close?.();
  expect(await gone(first.pid)).toBe(true);
});

test("text streams in pieces of one run, and a question is answered yes or no with the agent's own options", async () => {
  const session = start({}, "--no-load");
  const picked: string[] = [];
  for (const allow of [true, false]) {
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text: "ask first" })) {
      events.push(e);
      if (e.type !== "question") continue;
      expect(e).toMatchObject({
        title: "Fake wants to use write",
        tool: "write",
        input: { filepath: "/thread/note.txt" },
      });
      session.answer("nobody asked this", { allow: true }); // ignored
      session.answer(e.id, { allow });
    }
    expect(kinds(events)).toEqual([
      "session",
      "tool write running",
      "tool write running",
      "question",
      `tool write ${allow ? "done" : "failed"}`,
      "text",
      "text",
      "done",
    ]);
    const texts = events.filter((e) => e.type === "text");
    expect(new Set(texts.map((e) => e.id)).size).toBe(1);
    picked.push(said(events));
  }
  // Yes is "this once", though the agent offered "always" first.
  expect(picked).toEqual(["Picked once.", "Picked reject."]);
  session.close?.();
});

test("an agent that offers only a lasting yes or no gets neither, and the turn says why", async () => {
  for (const allow of [true, false]) {
    const session = start({}, "--no-load", "--always-only");
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text: "ask first" })) {
      events.push(e);
      if (e.type === "question") session.answer(e.id, { allow });
    }
    expect(said(events)).not.toContain("Picked");
    expect(events.at(-1)).toMatchObject({ type: "done", reason: "failed" });
    expect((events.at(-1) as { error?: string }).error).toContain("for one time only");
    session.close?.();
  }
});

test("stopping ends the turn as stopped, even one waiting on a question", async () => {
  for (const text of ["wait here", "ask first"]) {
    const session = start();
    const events: AgentEvent[] = [];
    for await (const e of session.send({ text })) {
      events.push(e);
      if (e.type === (text === "ask first" ? "question" : "text")) session.stop();
    }
    expect(events.at(-1)).toEqual({ type: "done", reason: "stopped" });
    expect(events.filter((e) => e.type === "done")).toHaveLength(1);
  }
});

test("stopping while the agent is still starting ends the turn too", async () => {
  const session = start();
  const events = all(session.send({ text: "wait here" }));
  session.stop();
  expect((await events).at(-1)).toEqual({ type: "done", reason: "stopped" });
});

test("a conversation is carried on by loading it, without saying the old one again", async () => {
  const session = start({ resume: "ses_old", instructions: "You are in mockingbird." });
  const first = await echo(session);
  expect(first.events[0]).toEqual({ type: "session", id: "ses_old" });
  expect(first).toMatchObject({ loaded: true, text: "echo", started: { sessionId: "ses_old" } });
  expect(said(first.events)).not.toContain("an old answer");
  // An agent that can load is started for each turn, so nothing is left running between them.
  expect(await gone(first.pid)).toBe(true);
  const second = await echo(session);
  expect(second).toMatchObject({ loaded: true, prompts: 1 });
  expect(second.pid).not.toBe(first.pid);
  expect(await gone(second.pid)).toBe(true);
});

test("a conversation the agent can't load starts again as a new one", async () => {
  // It can load, but no longer has this one.
  const lost = await echo(start({ resume: "ses_gone", instructions: "Hello." }));
  expect(lost.events[0]).toEqual({ type: "session", id: "ses_new1" });
  expect(lost).toMatchObject({ loaded: false, text: "Hello.\n\necho" });
  // A load that fails once and then works is the same conversation, not a new one.
  const shaky = await echo(start({ resume: "ses_shaky" }));
  expect(shaky.events[0]).toEqual({ type: "session", id: "ses_shaky" });
  expect(shaky.loaded).toBe(true);
  // It can't load at all.
  const session = start({ resume: "ses_old" }, "--no-load");
  const never = await echo(session);
  expect(never.events[0]).toEqual({ type: "session", id: "ses_new1" });
  expect(never.loaded).toBe(false);
  session.close?.();
});

test("an agent that dies, isn't signed in, can't start or isn't installed says so in plain words", async () => {
  const died = await all(start().send({ text: "die now" }));
  expect(died[0]?.type).toBe("session");
  expect(died.filter((e) => e.type === "done")).toHaveLength(1);
  expect(died.at(-1)).toEqual({
    type: "done",
    reason: "failed",
    error: "Fake stopped before it finished. Send your message again.",
  });

  const signedOut = await all(start({}, "--signed-out").send({ text: "hi" }));
  expect(signedOut).toEqual([
    {
      type: "done",
      reason: "failed",
      error: `Fake couldn't sign in. Run ${process.execPath} in a terminal once to sign in, then try again.`,
    },
  ]);

  // Its own words about signing in are shown beside the advice.
  const logIn = await all(start({}, "--log-in").send({ text: "hi" }));
  expect(logIn).toEqual([
    {
      type: "done",
      reason: "failed",
      error: `Fake couldn't sign in. Run ${process.execPath} in a terminal once to sign in, then try again. It said: Please log in with your Google account first.`,
    },
  ]);

  for (const words of [
    "You must be signed in to continue.",
    "not signed in",
    "Signing in failed.",
    "Logging in failed.",
  ]) {
    expect(await all(start({}, `--refusal=${words}`).send({ text: "hi" }))).toEqual([
      {
        type: "done",
        reason: "failed",
        error: `Fake couldn't sign in. Run ${process.execPath} in a terminal once to sign in, then try again. It said: ${words}`,
      },
    ]);
  }

  // A refusal of the account or the client isn't about signing in: its words, and no advice (#417).
  const refused = await all(start({}, "--refused").send({ text: "hi" }));
  expect(refused).toEqual([
    {
      type: "done",
      reason: "failed",
      error:
        "Fake couldn't go on. It said: This client is no longer supported for Fake Assist for individuals. Please move to the Other suite: https://other.example",
    },
  ]);

  const broken = acp({ id: "x", name: "Broken", command: process.execPath, args: ["-e", "0"] });
  expect(await all(broken.start({ dir: import.meta.dir }).send({ text: "hi" }))).toEqual([
    {
      type: "done",
      reason: "failed",
      error: `Broken couldn't start. Run ${process.execPath} in a terminal once to check it works, then try again.`,
    },
  ]);

  const missing = acp({ id: "x", name: "Nobody", command: "mockingbird-no-such-agent" });
  expect(await all(missing.start({ dir: import.meta.dir }).send({ text: "hi" }))).toEqual([
    {
      type: "done",
      reason: "failed",
      error: "Nobody isn't installed on this computer. Install it, then try again.",
    },
  ]);
});

test("updates we don't show, or can't read, are no events", () => {
  const s = seen();
  const none = [
    undefined,
    "text",
    { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hm" } },
    { sessionUpdate: "plan", entries: [] },
    { sessionUpdate: "something_new" },
    { sessionUpdate: "agent_message_chunk", content: { type: "image", data: "…" } },
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: 5 } },
    { sessionUpdate: "tool_call", title: "no id" },
  ];
  expect(none.flatMap((u) => acpEvents(u, s))).toEqual([]);
  // A result for a tool whose start we never saw still shows, and text after it is a new run.
  const text = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "a" } };
  expect(acpEvents(text, s)).toEqual([{ type: "text", id: "text:0", delta: "a" }]);
  expect(
    acpEvents(
      { sessionUpdate: "tool_call_update", toolCallId: "c9", status: "failed", rawOutput: "no" },
      s,
    ),
  ).toEqual([{ type: "tool", id: "c9", name: "tool", state: "failed", output: "no" }]);
  // An update that says nothing new about the state leaves it as it was.
  expect(acpEvents({ sessionUpdate: "tool_call_update", toolCallId: "c9" }, s)).toMatchObject([
    { state: "failed" },
  ]);
  expect(acpEvents(text, s)).toEqual([{ type: "text", id: "text:1", delta: "a" }]);
});
