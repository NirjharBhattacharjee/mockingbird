import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A stand-in for `codex app-server` (#467). The driver's tests start it as a
 * real program. Its answers to `initialize` and `thread/start` and its error
 * for a thread it doesn't have are what codex 0.179 sent with no sign-in,
 * cut down; the turn in `codex-turn.jsonl` is shaped from the protocol that
 * version prints (`codex app-server generate-ts`), since a real turn needs a
 * paid sign-in. Like the real one it leaves out `"jsonrpc"`. A word in the
 * message picks another turn:
 *   ask   asks before a command runs, then runs it or not
 *   look  mockingbird's look question, as 0.179 forwarded an elicitation
 *         from a tool server with no sign-in: the look's stem kept in
 *         `_meta`, dropped from the schema. "unbound" leaves the turn out,
 *         as 0.179 does when it can't tie one to the question.
 *   pick  Codex's own question with choices (request_user_input); "secret" marks
 *         it secret, "twice" asks two with the same words and the second with no id
 *   wait  says a word, then waits to be interrupted
 *   fail  ends the turn failed, with Codex's words
 *   die   says a word, then exits
 *   echo  says what it was started with and sent
 */

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };

const recorded = readFileSync(join(import.meta.dir, "codex-turn.jsonl"), "utf8");
const send = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
/** Threads it has on disk: one saved before this program started, and those it starts. */
const threads = new Set(["thr_saved"]);
let thread = "";
let turns = 0;
let initialized = false;
let started: unknown;
let resumed = false;
let interrupt = () => {};
const asked = new Map<number, (result: unknown) => void>();

const turn = (id: string, status: string, error: object | null = null) => ({
  id,
  clientTurnId: null,
  items: [],
  itemsView: "notLoaded",
  status,
  error,
});
const note = (method: string, params: object) =>
  send({ method, params: { threadId: thread, ...params } });
const say = (turnId: string, text: string) => {
  const half = Math.ceil(text.length / 2);
  for (const delta of [text.slice(0, half), text.slice(half)]) {
    note("item/agentMessage/delta", { turnId, itemId: `msg_${turnId}`, delta });
  }
};
/** Sends a request to the client, and the answer it gets back. */
const ask = (id: number, method: string, params: object) => {
  const answer = new Promise<unknown>((r) => asked.set(id, r));
  send({ id, method, params });
  return answer;
};
const end = (turnId: string, status: string, error: object | null = null) =>
  note("turn/completed", { turn: turn(turnId, status, error) });

async function play(turnId: string, text: string) {
  note("turn/started", { turn: turn(turnId, "inProgress") });
  if (/\bdie\b/.test(text)) {
    say(turnId, "Working");
    process.exit(1);
  }
  if (/\bwait\b/.test(text)) {
    say(turnId, "Working");
    await new Promise<void>((r) => {
      interrupt = r;
    });
    return end(turnId, "interrupted");
  }
  if (/\bfail\b/.test(text)) {
    note("error", {
      turnId,
      willRetry: false,
      error: { message: "stream disconnected before completion", codexErrorInfo: null },
    });
    return end(turnId, "failed", {
      message: "stream disconnected before completion\nmore detail",
      codexErrorInfo: null,
      additionalDetails: null,
    });
  }
  if (/\becho\b/.test(text)) {
    say(turnId, JSON.stringify({ started, resumed, initialized, turns, pid: process.pid, text }));
    return end(turnId, "completed");
  }
  if (/\bask\b/.test(text)) {
    const item = {
      type: "commandExecution",
      id: "call_ask",
      command: "/bin/zsh -lc 'rm old.txt'",
      cwd: "/thread",
      status: "inProgress",
      aggregatedOutput: null,
    };
    note("item/started", { turnId, item });
    const answer = ask(7, "item/commandExecution/requestApproval", {
      kind: "command",
      threadId: thread,
      turnId,
      itemId: "call_ask",
      startedAtMs: 1,
      command: item.command,
      cwd: "/thread",
      reason: "Delete old.txt?",
      proposedExecpolicyAmendment: ["rm"],
    });
    const decision = String((obj(await answer) as { decision?: unknown }).decision);
    const yes = decision === "accept";
    note("item/completed", {
      turnId,
      item: { ...item, status: yes ? "completed" : "declined", aggregatedOutput: yes ? "" : null },
    });
    if (decision === "cancel") return end(turnId, "interrupted");
    say(turnId, `Got ${decision}.`);
    return end(turnId, "completed");
  }
  if (/\blook\b/.test(text)) {
    const item = {
      type: "mcpToolCall",
      id: "call_look",
      server: "mockingbird",
      tool: "edit",
      status: "inProgress",
      arguments: { project: "p" },
      result: null,
      error: null,
    };
    note("item/started", { turnId, item });
    const answer = ask(0, "mcpServer/elicitation/request", {
      threadId: thread,
      turnId: /\bunbound\b/.test(text) ? null : turnId,
      serverName: "mockingbird",
      environmentId: null,
      mode: "form",
      _meta: { "x-mockingbird-look": "look-stem" },
      message: "Approve the look 'calm' for this video?",
      requestedSchema: { type: "object", properties: {} },
    });
    const { action, content } = obj(await answer);
    const yes = action === "accept";
    note("item/completed", { turnId, item: { ...item, status: yes ? "completed" : "failed" } });
    if (action === "cancel") return end(turnId, "interrupted");
    say(turnId, `Got ${action} ${JSON.stringify(content)}.`);
    return end(turnId, "completed");
  }
  if (/\bpick\b/.test(text)) {
    const answer = ask(8, "item/tool/requestUserInput", {
      threadId: thread,
      turnId,
      itemId: "call_pick",
      isBlocking: true,
      autoResolutionMs: null,
      questions: [
        {
          id: "pace",
          header: "Pace",
          question: "How fast should it cut?",
          isOther: true,
          isSecret: /\bsecret\b/.test(text),
          options: [
            { label: "Fast", description: "Cuts every beat" },
            { label: "Calm", description: "Lets shots breathe" },
          ],
        },
        ...(/\btwice\b/.test(text)
          ? [
              {
                header: "Pace",
                question: "How fast should it cut?",
                isOther: true,
                isSecret: false,
                options: [{ label: "Slow", description: "Holds every shot" }],
              },
            ]
          : []),
      ],
    });
    say(turnId, JSON.stringify(await answer));
    return end(turnId, "completed");
  }
  // Lines a client has to shrug off: an answer to nothing, a method it doesn't know,
  // another thread's text, and one for this thread's turn that isn't this one.
  send({ id: 4242, result: { nobody: "asked" } });
  send({ method: "remoteControl/status/changed", params: { status: "disabled" } });
  send({
    method: "item/agentMessage/delta",
    params: { threadId: "thr_other", turnId, itemId: "x", delta: "x" },
  });
  note("item/agentMessage/delta", { turnId: "turn_old", itemId: "x", delta: "x" });
  for (const line of recorded.split("\n").filter(Boolean)) {
    process.stdout.write(`${line.replaceAll("$THREAD", thread).replaceAll("$TURN", turnId)}\n`);
  }
}

function obj(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

for await (const line of console) {
  const m = JSON.parse(line) as Message;
  const { id, params = {} } = m;
  if (m.method === undefined) {
    asked.get(id as number)?.(m.result);
    asked.delete(id as number);
  } else if (m.method === "initialize") {
    send({
      id,
      result: {
        userAgent: "mockingbird/0.179.0",
        codexHome: "/h/.codex",
        platformFamily: "unix",
        platformOs: "macos",
      },
    });
  } else if (m.method === "initialized") {
    initialized = true;
  } else if (m.method === "thread/start") {
    started = params;
    thread = `thr_new${threads.size}`;
    threads.add(thread);
    send({
      id,
      result: {
        thread: { id: thread, turns: [] },
        model: "gpt-6.3-astra",
        approvalPolicy: "on-request",
      },
    });
    note("thread/started", { thread: { id: thread } });
  } else if (m.method === "thread/resume") {
    const want = String(params.threadId);
    if (want === "thr_broken") {
      send({ id, error: { code: -32603, message: "rollout file is corrupt" } });
      continue;
    }
    if (!threads.has(want)) {
      send({ id, error: { code: -32600, message: `no rollout found for thread id ${want}` } });
      continue;
    }
    started = params;
    resumed = true;
    thread = want;
    send({ id, result: { thread: { id: thread, turns: [] }, model: "gpt-6.3-astra" } });
  } else if (m.method === "turn/start") {
    turns++;
    const turnId = `turn_${turns}`;
    const text = (params.input as { text: string }[])[0]?.text ?? "";
    send({ id, result: { turn: turn(turnId, "inProgress") } });
    play(turnId, text);
  } else if (m.method === "turn/interrupt") {
    send({ id, result: {} });
    interrupt();
  }
}
