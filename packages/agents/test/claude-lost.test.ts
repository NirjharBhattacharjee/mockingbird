import { expect, test } from "bun:test";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, claude } from "../src/index.ts";

/** A conversation Claude Code no longer has (#919), with the SDK's `query` stood in for. */

const GONE = "No conversation found with session ID: s-old";
const message = (m: object) => m as unknown as SDKMessage;
const result = (more: object) =>
  message({ type: "result", subtype: "success", is_error: false, modelUsage: {}, ...more });
const hook = message({ type: "system", subtype: "hook_started", session_id: "s-old" });
const init = message({ type: "system", subtype: "init", session_id: "s-new" });

type Request = { prompt: AsyncIterable<SDKUserMessage>; options: { resume?: string } };
/** Claude whose first query plays `first`, and any later one a plain turn. */
function lost(first: () => AsyncGenerator<SDKMessage>) {
  const resumed: (string | undefined)[] = [];
  const sent: unknown[] = [];
  const query = ({ prompt, options }: Request) => {
    resumed.push(options.resume);
    const play = async function* () {
      for await (const m of prompt) {
        sent.push(m.message.content);
        break;
      }
      if (resumed.length === 1) return yield* first();
      yield init;
      yield result({});
    };
    return Object.assign(play(), { interrupt: async () => {}, close: () => {} });
  };
  const agent = claude({ program: "claude", query: query as never });
  return { session: agent.start({ dir: ".", resume: "s-old" }), resumed, sent };
}
const all = async (events: AsyncIterable<AgentEvent>) => {
  const out: AgentEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const failure = result({ subtype: "error_during_execution", is_error: true, errors: [GONE] });

const WAYS: [string, () => AsyncGenerator<SDKMessage>][] = [
  [
    "thrown",
    // biome-ignore lint/correctness/useYield: it fails before it says anything
    async function* () {
      throw new Error(GONE);
    },
  ],
  [
    "a result",
    async function* () {
      yield hook;
      yield failure;
    },
  ],
];
for (const [how, first] of WAYS) {
  test(`a conversation that's gone (${how}) goes on as a new one, and the thread says so`, async () => {
    const { session, resumed, sent } = lost(first);
    const events = await all(session.send({ text: "trim it" }));
    expect(events.map((e) => e.type)).toEqual(["text", "session", "done"]);
    expect(events[0]?.type === "text" && events[0].delta).toContain("couldn't be picked up");
    expect(events[1]).toEqual({ type: "session", id: "s-new" });
    expect(events[2]).toEqual({ type: "done", reason: "finished" });
    expect(resumed).toEqual(["s-old", undefined]);
    // Each query was given the message once; the first did nothing with it.
    expect(sent).toEqual(["trim it", "trim it"]);
    // The next message carries the new conversation on.
    expect((await all(session.send({ text: "more" }))).at(-1)).toMatchObject({
      reason: "finished",
    });
    expect(resumed).toEqual(["s-old", undefined, "s-new"]);
  });
}

test("a turn that said something, or failed another way, isn't sent again", async () => {
  for (const [first, error] of [
    [
      async function* () {
        yield init;
        throw new Error(GONE);
      },
      GONE,
    ],
    [
      async function* () {
        yield hook;
        throw new Error("exited with code 1");
      },
      "exited with code 1",
    ],
  ] as [() => AsyncGenerator<SDKMessage>, string][]) {
    const { session, resumed } = lost(first);
    const events = await all(session.send({ text: "trim it" }));
    expect(events.at(-1)).toEqual({ type: "done", reason: "failed", error });
    expect(resumed).toEqual(["s-old"]);
  }
});

test("a new conversation that says the same isn't tried a third time", async () => {
  let queries = 0;
  const query = () => {
    queries++;
    const play = async function* () {
      yield failure;
    };
    return Object.assign(play(), { interrupt: async () => {}, close: () => {} });
  };
  const agent = claude({ program: "claude", query: query as never });
  const events = await all(agent.start({ dir: ".", resume: "s-old" }).send({ text: "trim it" }));
  expect(events.at(-1)).toEqual({ type: "done", reason: "failed", error: GONE });
  expect(queries).toBe(2);
});

test("stopping as the conversation turns out to be gone ends the turn", async () => {
  let fail = () => {};
  const { session, resumed } = lost(async function* () {
    await new Promise<void>((r) => {
      fail = r;
    });
    throw new Error(GONE);
  });
  const events = all(session.send({ text: "trim it" }));
  await Bun.sleep(10);
  session.stop();
  fail();
  expect(await events).toEqual([{ type: "done", reason: "stopped" }]);
  expect(resumed).toEqual(["s-old"]);
});
