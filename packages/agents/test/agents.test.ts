import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { copyOf, seen } from "../src/claude.ts";
import {
  type AgentEvent,
  type Answer,
  claude,
  claudeEvents,
  promptOf,
  scripted,
} from "../src/index.ts";

const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const kinds = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "tool" ? `tool ${e.name} ${e.state}` : e.type));
const said = (events: AgentEvent[]) =>
  events.map((e) => (e.type === "text" ? e.delta : "")).join("");

test("a scripted turn starts with its session and ends with done", async () => {
  const session = scripted().start({ dir: "." });
  const events = await all(session.send({ text: "trim the intro" }));
  expect(kinds(events)).toEqual([
    "session",
    "text",
    "text",
    "tool edit running",
    "tool edit done",
    "text",
    "usage",
    "done",
  ]);
  expect(said(events)).toBe("Looking at the project.Done: trim the intro");
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
  // The same conversation again, by the id it gave.
  const again = scripted().start({ dir: ".", resume: "scripted-1" });
  expect((await all(again.send({ text: "more" })))[0]).toEqual({
    type: "session",
    id: "scripted-1",
  });
});

test("a question holds the turn until it's answered, and the script sees the answer", async () => {
  const agent = scripted(function* (_turn, _n, answers) {
    yield { type: "question", id: "q1", title: "Render it?", tool: "render", input: {} };
    yield { type: "text", id: "t", delta: answers[0]?.allow ? "Rendering." : "Left it." };
  });
  const session = agent.start({ dir: "." });
  const got: AgentEvent[] = [];
  const answers: Answer[] = [{ allow: true }, { allow: false }];
  for (const answer of answers) {
    for await (const e of session.send({ text: "go" })) {
      got.push(e);
      if (e.type === "question") {
        session.answer("nobody asked this", { allow: true }); // ignored
        session.answer(e.id, answer);
      }
    }
  }
  expect(said(got)).toBe("Rendering.Left it.");
});

test("stopping a turn ends it, even one waiting on a question", async () => {
  const agent = scripted(function* () {
    yield { type: "text", id: "t", delta: "one" };
    yield { type: "question", id: "q1", title: "Go on?", tool: "render", input: {} };
    yield { type: "text", id: "t", delta: "never said" };
  });
  const session = agent.start({ dir: "." });
  const got: AgentEvent[] = [];
  for await (const e of session.send({ text: "go" })) {
    got.push(e);
    if (e.type === "question") session.stop();
  }
  expect(kinds(got)).toEqual(["session", "text", "question", "done"]);
  expect(got.at(-1)).toEqual({ type: "done", reason: "stopped" });
});

test("attached files go to the agent by path", () => {
  expect(promptOf({ text: "use this" })).toBe("use this");
  expect(promptOf({ text: "use this", files: ["/a/logo.png", "/a/b.mov"] })).toBe(
    "use this\n\nAttached files:\n- /a/logo.png\n- /a/b.mov",
  );
});

/** A real turn, recorded once (#374): Claude asks a question, gets "Blue", and replies. */
const recorded = readFileSync(join(import.meta.dir, "fixtures", "claude-question.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as SDKMessage);

test("a recorded Claude turn becomes the same events every agent gives", () => {
  const state = seen();
  const events = recorded.flatMap((m) => claudeEvents(m, state));
  expect(kinds(events)).toEqual([
    "session",
    "tool AskUserQuestion running",
    "tool AskUserQuestion done",
    "text",
    "text",
    "usage",
    "done",
  ]);
  expect(said(events)).toBe("The title will be blue.");
  const usage = events.find((e) => e.type === "usage");
  expect(usage).toMatchObject({ model: "claude-haiku-5-5", outputTokens: 216 });
  expect(events.at(-1)).toEqual({ type: "done", reason: "finished" });
  expect(state.session).toBe(events[0]?.type === "session" ? events[0].id : "");
});

const message = (m: object) => m as unknown as SDKMessage;
const result = (more: object) =>
  message({ type: "result", subtype: "success", is_error: false, modelUsage: {}, ...more });

test("a turn that failed or was stopped says so", () => {
  expect(
    claudeEvents(result({ subtype: "error_max_turns", is_error: true, errors: [] }), seen()),
  ).toEqual([{ type: "done", reason: "failed", error: "error_max_turns" }]);
  expect(claudeEvents(result({ is_error: true, result: "Not signed in" }), seen())).toEqual([
    { type: "done", reason: "failed", error: "Not signed in" },
  ]);
  const stopped = seen();
  stopped.stopped = true;
  expect(claudeEvents(result({ subtype: "error_during_execution", errors: [] }), stopped)).toEqual([
    { type: "done", reason: "stopped" },
  ]);
});

test("whole text is said only when it didn't stream, and a subagent's messages are left out", () => {
  const assistant = (id: string, parent: string | null = null) =>
    message({
      type: "assistant",
      parent_tool_use_id: parent,
      message: { id, content: [{ type: "text", text: "Hello." }] },
    });
  const state = seen();
  expect(claudeEvents(assistant("m1"), state)).toEqual([
    { type: "text", id: "m1:w0", delta: "Hello." },
  ]);
  state.streamed.add("m2");
  expect(claudeEvents(assistant("m2"), state)).toEqual([]);
  expect(claudeEvents(assistant("m3", "toolu_1"), state)).toEqual([]);
  // A failed tool, named from the call that started it.
  state.tools.set("toolu_2", "Bash");
  expect(
    claudeEvents(
      message({
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "toolu_2", is_error: true, content: "exit 1" },
          ],
        },
      }),
      state,
    ),
  ).toEqual([{ type: "tool", id: "toolu_2", name: "Bash", state: "failed", output: "exit 1" }]);
});

test("without Claude installed, a turn fails with what to do", async () => {
  const events = await all(claude({ program: "" }).start({ dir: "." }).send({ text: "hi" }));
  expect(events).toEqual([
    {
      type: "done",
      reason: "failed",
      error: "Claude isn't installed on this computer. Install Claude Code, then try again.",
    },
  ]);
});

/** A stand-in for the SDK's `query`: says the session started, then waits to be stopped. */
function fakeQuery(calls: string[]) {
  let end = () => {};
  const ended = new Promise<void>((r) => {
    end = r;
  });
  const query = (async function* () {
    yield { type: "system", subtype: "init", session_id: "s1" } as SDKMessage;
    await ended;
  })();
  return Object.assign(query, {
    interrupt: async () => {
      calls.push("interrupt");
      end();
    },
    close: () => calls.push("close"),
  });
}

test("a reader that leaves a Claude turn early stops it", async () => {
  const calls: string[] = [];
  const session = claude({
    program: "claude",
    query: (() => fakeQuery(calls)) as never,
  }).start({ dir: "." });
  for await (const e of session.send({ text: "hi" })) {
    expect(e).toEqual({ type: "session", id: "s1" });
    break;
  }
  expect(calls).toEqual(["interrupt"]);
});

test("stopping a Claude turn ends it as stopped", async () => {
  const calls: string[] = [];
  const session = claude({
    program: "claude",
    query: (() => fakeQuery(calls)) as never,
  }).start({ dir: "." });
  const events: AgentEvent[] = [];
  for await (const e of session.send({ text: "hi" })) {
    events.push(e);
    if (e.type === "session") session.stop();
  }
  expect(events.at(-1)).toEqual({ type: "done", reason: "stopped" });
  expect(calls).toContain("interrupt");
});

test("a crashed turn's zeroed usage doesn't replace the totals", () => {
  const zero = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUSD: 0,
  };
  const events = claudeEvents(
    {
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      errors: ["boom"],
      modelUsage: { sonnet: zero },
    } as unknown as SDKMessage,
    seen(),
  );
  expect(events).toEqual([{ type: "done", reason: "failed", error: "boom" }]);
});

test("what Claude says about the plan's limit is passed on, with the reset in ms", () => {
  const limit = (rate_limit_info: object) =>
    claudeEvents(message({ type: "rate_limit_event", rate_limit_info }), seen());
  expect(
    limit({
      status: "allowed_warning",
      rateLimitType: "five_hour",
      utilization: 0.86,
      resetsAt: 1_796_700_000,
    }),
  ).toEqual([
    { type: "limit", state: "near", window: "five_hour", used: 0.86, resetsAt: 1_796_700_000_000 },
  ]);
  expect(limit({ status: "rejected" })).toEqual([{ type: "limit", state: "reached" }]);
  expect(limit({ status: "allowed" })).toEqual([{ type: "limit", state: "ok" }]);
});

test("a tool's own yes-or-no question waits for the user, and the workspace's tools need none", async () => {
  type Options = {
    canUseTool: (tool: string, input: object, o: object) => Promise<unknown>;
    onElicitation: (request: object, o: object) => Promise<unknown>;
  };
  let options: Options | undefined;
  const session = claude({
    program: "claude",
    query: ((q: { options: Options }) => {
      options = q.options;
      return fakeQuery([]);
    }) as never,
  }).start({ dir: ".", servers: { mockingbird: { command: "x" } } });
  const { signal } = new AbortController();
  const replies: unknown[] = [];
  for await (const e of session.send({ text: "hi" })) {
    if (e.type === "session") {
      replies.push(await options?.canUseTool("mcp__mockingbird__render", { a: 1 }, { signal }));
      options
        ?.onElicitation(
          {
            serverName: "mockingbird",
            message: "Is this look approved?",
            requestedSchema: { type: "object", properties: {}, "x-mockingbird-look": "warm" },
          },
          { signal },
        )
        .then((r) => {
          replies.push(r);
          session.stop();
        });
    }
    if (e.type === "question") {
      // The look's stem, never shown, tells the page which board to show (#420).
      expect(e).toMatchObject({
        title: "Is this look approved?",
        tool: "",
        input: { look: "warm" },
      });
      session.answer(e.id, { allow: true });
    }
  }
  expect(replies).toEqual([
    { behavior: "allow", updatedInput: { a: 1 } },
    { action: "accept", content: {} },
  ]);
});

test("a plugin's copy of the workspace's engine is left out of the turn and refused (#418)", async () => {
  type Options = {
    disallowedTools: string[];
    canUseTool: (tool: string, input: object, o: object) => Promise<unknown>;
  };
  let options: Options | undefined;
  const session = claude({
    program: "claude",
    query: ((q: { options: Options }) => {
      options = q.options;
      return fakeQuery([]);
    }) as never,
  }).start({ dir: ".", servers: { mockingbird: { command: "x" } } });
  const { signal } = new AbortController();
  const replies: unknown[] = [];
  for await (const e of session.send({ text: "hi" })) {
    if (e.type !== "session") continue;
    for (const tool of [
      "mcp__plugin_mockingbird_mockingbird__edit",
      "mcp__plugin_mockingbird-dev_mockingbird__render",
      "mcp__mockingbird__edit",
    ]) {
      replies.push(await options?.canUseTool(tool, {}, { signal }));
    }
    session.stop();
  }
  expect(options?.disallowedTools).toEqual(["mcp__plugin_mockingbird_mockingbird"]);
  expect(replies.map((r) => (r as { behavior: string }).behavior)).toEqual([
    "deny",
    "deny",
    "allow",
  ]);
  expect(copyOf("mockingbird", "mcp__plugin_notes_notmockingbird__x")).toBe(false);
});

test("a new scripted session never takes an id an earlier one was resumed under", async () => {
  const agent = scripted();
  const ids = async (resume?: string) => {
    for await (const e of agent.start({ dir: ".", resume }).send({ text: "hi" })) {
      if (e.type === "session") return e.id;
    }
  };
  expect(await Promise.all([ids("scripted-1"), ids(), ids()])).toEqual([
    "scripted-1",
    "scripted-2",
    "scripted-3",
  ]);
});
