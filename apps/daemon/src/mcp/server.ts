import { cancellable } from "@mockingbird/motion/children";
import { INSTRUCTIONS } from "../guide.ts";
import { Client } from "./client.ts";
import { mcpTools } from "./tools.ts";
import type { Call, Message, Prompt, Tool } from "./types.ts";

/**
 * `mockingbird mcp` (#88): mockingbird's local functions as Model Context
 * Protocol tools, for an AI client the user registers it with. It speaks
 * JSON-RPC over stdin/stdout only, no port, and calls no model in the
 * cloud. What a tool returns goes wherever the client sends it.
 */

export const PROMPTS: Prompt[] = [
  {
    name: "make_short",
    description:
      "Cut a vertical Short or Reel, with captions, out of a longer video using mockingbird's tools.",
    arguments: [{ name: "path", description: "Absolute path to the video", required: true }],
    text: ({ path }) => `Make a vertical short from the video at ${path}, with mockingbird's tools.

1. Call \`transcribe\` on it for an outline with timestamps. If what's on screen matters (slides, a demo), call \`frames\` too and look at the stills.
2. Pick one to three moments of 15 to 60 seconds that make sense to someone who hasn't seen the rest: one idea, a clear start, a finished last sentence. Tell me which and why before going on, unless I already said what I want.
3. For each moment, call \`transcribe\` with \`from\`/\`to\` a little either side of it and \`words: true\`. Put each cut just before a word starts and just after a sentence's last word ends. Cut out long pauses and false starts inside a moment by splitting it into several clips.
4. Call \`captions\` with the same clips for word-by-word SRT timed to the finished video. Fix any misheard word in it (\`dictionary_list\` has the names).
5. Call \`frames\` with \`from\`/\`to\` over each moment to see where the speaker is, and give each clip a \`focus\` on them. For a screen recording with a webcam in a corner, use \`split\` instead: the screen on top, the webcam below, and \`captionsY: 0.5\`.
6. Call \`render\` with the clips, \`vertical: true\` and the captions. One call per short.
7. Tell me where each file is, how long it is, what it covers, and whether the captions are drawn on or in a separate .srt.`,
  },
];

/**
 * The MCP versions this server speaks, newest first. It uses nothing newer
 * than tools, prompts, progress notifications (a progress `message` is
 * 2025-03-26's; older clients ignore it) and elicitation (2025-06-18's, only
 * with a client that offers it).
 */
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

/**
 * A call's progress as `notifications/progress` for its `progressToken`
 * (#320), each one further on than the last, as MCP requires. No token, no
 * notifications. `ask` is the client's, if it can ask the user (#321).
 */
function callFor(
  message: Message,
  send: (message: object) => void,
  client: Client,
  signal: AbortSignal,
): Call {
  const progressToken = message.params?._meta?.progressToken;
  let last = Number.NEGATIVE_INFINITY;
  return {
    ask: client.ask,
    progress: (progress, total, text) => {
      if (progressToken === undefined || signal.aborted || !(progress > last)) return;
      last = progress;
      const params = { progressToken, progress, total, ...(text ? { message: text } : {}) };
      send({ jsonrpc: "2.0", method: "notifications/progress", params });
    },
  };
}

/**
 * One JSON-RPC message in, its reply out; undefined for a notification or a
 * reply to the server's own request, which goes to `client`. `send` writes
 * anything else to the client while the call runs.
 */
export async function handle(
  message: Message,
  tools: Tool[],
  prompts: Prompt[] = [],
  send: (message: object) => void = () => {},
  client = new Client(send),
): Promise<object | undefined> {
  const { id, method, params } = message;
  if (method === undefined && ("result" in message || "error" in message)) {
    client.receive(message);
    return undefined;
  }
  if (method === "notifications/cancelled") client.cancel(params?.requestId);
  if (id === undefined) return undefined;
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize": {
      // The client's version if it's one this speaks, else the newest; the
      // client then decides whether it can go on (MCP lifecycle).
      const protocolVersion = VERSIONS.find((v) => v === params?.protocolVersion) ?? VERSIONS[0];
      client.started(params, protocolVersion);
      return reply({
        protocolVersion,
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: "mockingbird", version: "1" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "prompts/list":
      return reply({ prompts: prompts.map(({ text, ...prompt }) => prompt) });
    case "prompts/get": {
      const prompt = prompts.find((p) => p.name === params?.name);
      const missing = prompt?.arguments.find((a) => a.required && !params?.arguments?.[a.name]);
      if (!prompt || missing) {
        const message = prompt
          ? `${prompt.name} needs ${missing?.name}`
          : `no prompt ${params?.name}`;
        return { jsonrpc: "2.0", id, error: { code: -32602, message } };
      }
      return reply({
        description: prompt.description,
        messages: [
          { role: "user", content: { type: "text", text: prompt.text(params?.arguments ?? {}) } },
        ],
      });
    }
    case "tools/list":
      return reply({ tools: tools.map(({ run, ...tool }) => tool) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === params?.name);
      if (!tool) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `no tool ${params?.name}` } };
      }
      // A call the client cancelled gets no reply (MCP cancellation, #729):
      // what it started is killed, and it fails and cleans up as on any error.
      const signal = client.begin(id);
      try {
        const call = callFor(message, send, client, signal);
        const text = await cancellable(signal, () => tool.run(params?.arguments ?? {}, call));
        return signal.aborted ? undefined : reply({ content: [{ type: "text", text }] });
      } catch (error) {
        if (signal.aborted) return undefined;
        const text = error instanceof Error ? error.message : String(error);
        return reply({ content: [{ type: "text", text }], isError: true });
      } finally {
        client.end(id);
      }
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } };
  }
}

/** Serves every tool and prompt; `status` answers the status tool. */
export const serve = (status: () => Promise<object>, log: (m: string) => void) =>
  serveTools(mcpTools(status, log));

/** Serves `tools` and `prompts` on stdin/stdout until stdin closes. Logs go to stderr only. */
export async function serveTools(tools: Tool[], prompts = PROMPTS): Promise<number> {
  const decoder = new TextDecoder();
  let pending = "";
  const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const client = new Client(send);
  const answer = async (line: string) => {
    let message: Message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } })}\n`,
      );
      return;
    }
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "not a JSON-RPC message" } })}\n`,
      );
      return;
    }
    const reply = await handle(message, tools, prompts, send, client);
    if (reply) send(reply);
  };
  // Each request is answered when it's done, so a status call isn't stuck
  // behind a long transcribe. Replies carry their id, so order doesn't matter.
  const inFlight = new Set<Promise<void>>();
  const forget = client.cancelOnTerm(inFlight);
  const start = (line: string) => {
    // A reply that can't be written (the client closed the pipe) ends that
    // reply, not the session. stderr is the client's log, never the protocol.
    const p = answer(line)
      .catch((error) => console.error(`mcp: couldn't answer: ${error}`))
      .finally(() => inFlight.delete(p));
    inFlight.add(p);
  };
  for await (const chunk of Bun.stdin.stream()) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines.filter((l) => l.trim())) start(line);
  }
  if (pending.trim()) start(pending);
  // The client closed stdin: nobody will answer a question still open, and
  // what it asked for is finished before exiting.
  client.close();
  await Promise.all(inFlight);
  forget();
  return 0;
}
