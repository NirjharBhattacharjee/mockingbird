import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A stand-in for an agent that speaks the Agent Client Protocol (#390). The
 * driver's tests start it as a real program. What it sends is what OpenCode
 * 1.18 sent in recorded turns, with the paths cut short: its plain turn is
 * `acp-turn.jsonl`, and its answers to `initialize`, to a load, and to a
 * load of a session it doesn't have are OpenCode's too. A word anywhere in
 * the message, instructions included, picks another turn:
 *   ask   asks before its tool runs, and says which option it was given
 *   wait  says a word, then waits to be cancelled
 *   die   says a word, then exits
 *   echo  says what it was started with and sent
 * `--no-load` makes it an agent that can't load a session, and
 * `--signed-out` one that wants a sign-in before a new session, `--log-in` one
 * that says so in words, `--refused` one whose provider has ended the client, and
 * `--refusal=<words>` one that refuses a new session with those words.
 * `--late` plays the old conversation back after a load has answered, as Gemini
 * CLI's code does, and `--endless` never stops playing it. `--chatty` answers a
 * load, then lists its commands again and again. `--parent=<file>`
 * starts itself again as a child, as Gemini CLI does, and `--hang=<file>` is
 * that child: it says nothing, doesn't leave when its input closes, and writes
 * its pid to the file.
 */

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };

const flags = new Set(process.argv.slice(2));
const recorded = readFileSync(join(import.meta.dir, "acp-turn.jsonl"), "utf8");
const raw = (line: string) => process.stdout.write(`${line}\n`);
const send = (m: object) => raw(JSON.stringify({ jsonrpc: "2.0", ...m }));
const update = (sessionId: unknown, u: object) =>
  send({ method: "session/update", params: { sessionId, update: u } });
/** Text, in two pieces. */
const say = (sessionId: unknown, text: string, more: object = {}) => {
  const half = Math.ceil(text.length / 2);
  for (const part of [text.slice(0, half), text.slice(half)]) {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: part },
      ...more,
    });
  }
};

const given = (flag: string) =>
  process.argv.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);
const parent = given("--parent");
if (parent) {
  const child = Bun.spawn([process.execPath, import.meta.path, `--hang=${parent}`], {
    stdio: ["inherit", "inherit", "inherit"],
  });
  process.exit(await child.exited);
}
const hang = given("--hang");
if (hang) {
  writeFileSync(hang, String(process.pid));
  await new Promise(() => setInterval(() => {}, 1000));
}

let sessions = 0;
let prompts = 0;
let loaded = false;
let shaken = 0;
let started: unknown;
let cancel = () => {};
const cancelled = () =>
  new Promise<"cancelled">((r) => {
    cancel = () => r("cancelled");
  });
const asked = new Map<number, (result: unknown) => void>();

async function prompt(id: number, params: Record<string, unknown>) {
  const sessionId = params.sessionId;
  const text = (params.prompt as { text: string }[])[0]?.text ?? "";
  prompts++;
  const end = (stopReason: string) => send({ id, result: { stopReason } });
  if (/\bdie\b/.test(text)) {
    say(sessionId, "Working");
    process.exit(1);
  }
  if (/\bwait\b/.test(text)) {
    say(sessionId, "Working");
    await cancelled();
    return end("cancelled");
  }
  if (/\becho\b/.test(text)) {
    if (flags.has("--late")) await Bun.sleep(300); // thinking, as a real one does
    say(
      sessionId,
      JSON.stringify({
        started,
        loaded,
        prompts,
        pid: process.pid,
        path: process.env.PATH,
        text,
      }),
    );
    return end("end_turn");
  }
  if (/\bask\b/.test(text)) {
    // As OpenCode asked before a write, with "always" moved first so a yes has to look for "once".
    const path = "/thread/note.txt";
    const call = { toolCallId: "call_1", kind: "edit" };
    update(sessionId, {
      sessionUpdate: "tool_call",
      ...call,
      title: "write",
      status: "pending",
      locations: [],
      rawInput: {},
    });
    update(sessionId, {
      sessionUpdate: "tool_call_update",
      ...call,
      title: "write",
      status: "in_progress",
      locations: [{ path }],
      rawInput: { filePath: path, content: "ready\n" },
    });
    const answer = new Promise<unknown>((r) => asked.set(0, r));
    send({
      id: 0,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: {
          ...call,
          title: path,
          status: "pending",
          locations: [{ path }],
          rawInput: { filepath: path, diff: "@@ -0,0 +1,1 @@\n+ready\n" },
          content: [{ type: "diff", path, oldText: "", newText: "ready\n" }],
        },
        options: [
          { optionId: "always", kind: "allow_always", name: "Always allow" },
          ...(flags.has("--always-only")
            ? [{ optionId: "never", kind: "reject_always", name: "Never allow" }]
            : [
                { optionId: "once", kind: "allow_once", name: "Allow once" },
                { optionId: "reject", kind: "reject_once", name: "Reject" },
              ]),
        ],
      },
    });
    const got = await Promise.race([answer, cancelled()]);
    const outcome = (got as { outcome?: { outcome?: string; optionId?: string } })?.outcome;
    if (got === "cancelled" || outcome?.outcome !== "selected") return end("cancelled");
    const yes = outcome.optionId !== "reject";
    // OpenCode asks the client to write the file too, though the client said it can't. It doesn't mind the no.
    if (yes)
      send({
        id: 1,
        method: "fs/write_text_file",
        params: { sessionId, path, content: "ready\n" },
      });
    // What it sends after a no wasn't recorded: a failed tool is this stand-in's guess.
    update(sessionId, {
      sessionUpdate: "tool_call_update",
      toolCallId: call.toolCallId,
      status: yes ? "completed" : "failed",
      title: path.slice(1),
      content: [
        {
          type: "content",
          content: { type: "text", text: yes ? "Wrote file successfully." : "The user said no." },
        },
      ],
    });
    say(sessionId, `Picked ${outcome.optionId}.`);
    return end("end_turn");
  }
  // Lines a client has to shrug off: not JSON, not an object, an answer to nothing,
  // a message it doesn't know, an update with no kind, and one for another session.
  raw("starting up, this is not JSON");
  raw("[1, 2]");
  send({ id: 4242, result: { nobody: "asked" } });
  send({ method: "session/something_new", params: { sessionId } });
  send({ method: "session/update", params: { sessionId } });
  update("ses_other", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "x" },
  });
  for (const line of recorded.split("\n").filter(Boolean)) {
    raw(line.replaceAll("$SESSION", String(sessionId)));
  }
  end("end_turn");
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
        protocolVersion: 1,
        agentCapabilities: { loadSession: !flags.has("--no-load") },
        authMethods: [],
        agentInfo: { name: "fake", version: "0" },
      },
    });
  } else if (m.method === "session/new") {
    started = params;
    const said = [...flags].find((f) => f.startsWith("--refusal="))?.slice("--refusal=".length);
    const refusal = said
      ? said
      : flags.has("--log-in")
        ? "Please log in with your Google account first.\nSecond line."
        : flags.has("--refused")
          ? "This client is no longer supported for Fake Assist for individuals. Please move to the Other suite: https://other.example\nSecond line."
          : flags.has("--signed-out") && "Authentication required";
    if (refusal) {
      send({ id, error: { code: -32000, message: refusal } });
    } else send({ id, result: { sessionId: `ses_new${++sessions}` } });
  } else if (m.method === "session/load") {
    // One load that fails and then works, as a passing fault would.
    if (params.sessionId === "ses_gone" || (params.sessionId === "ses_shaky" && !shaken++)) {
      send({ id, error: { code: -32603, message: "Internal error: OpenCode service failure" } });
      continue;
    }
    started = params;
    loaded = true;
    if (flags.has("--late") || flags.has("--endless")) {
      send({ id, result: {} });
      const { sessionId } = params;
      (async () => {
        for (let i = 0; i < 4 || flags.has("--endless"); i++) {
          await Bun.sleep(30);
          say(sessionId, "an old answer", { messageId: "old" });
          update(sessionId, { sessionUpdate: "tool_call", toolCallId: `old${i}`, title: "old" });
        }
      })();
      continue;
    }
    if (flags.has("--chatty")) {
      const { sessionId } = params;
      const u = { sessionUpdate: "available_commands_update", availableCommands: [] };
      setInterval(() => update(sessionId, u), 60);
    }
    // A load plays the old conversation back before it answers.
    update(params.sessionId, {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "an old question" },
    });
    say(params.sessionId, "an old answer");
    send({ id, result: {} });
  } else if (m.method === "session/prompt") {
    prompt(id as number, params);
  } else if (m.method === "session/cancel") {
    cancel();
  }
}
