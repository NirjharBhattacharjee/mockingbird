import type { CanUseTool, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { type Agent, type AgentEvent, type Answer, clip, promptOf, type Session } from "./types.ts";

/**
 * Claude, through Anthropic's Agent SDK (#374). The SDK starts the `claude`
 * the user installed, signed in as they are, with their settings and
 * plugins. It's loaded only when a Claude turn starts, so the rest of
 * mockingbird works without it.
 */

/** What a turn's messages so far have told us. */
export type Seen = {
  session?: string;
  /** The message being streamed, to name its runs of text. */
  message: string;
  /** Messages whose text arrived in pieces, so the whole one isn't said twice. */
  streamed: Set<string>;
  /** Tool calls by id, to name the tool when its result comes. */
  tools: Map<string, string>;
  stopped: boolean;
  done: boolean;
};

export const seen = (session?: string): Seen => ({
  session,
  message: "",
  streamed: new Set(),
  tools: new Map(),
  stopped: false,
  done: false,
});

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b) => (b?.type === "text" ? String(b.text) : "")).join("")
      : "";

/** One SDK message as the events it stands for. A subagent's own messages are left out. */
export function claudeEvents(m: SDKMessage, s: Seen): AgentEvent[] {
  const out: AgentEvent[] = [];
  if (m.type === "system" && m.subtype === "init" && m.session_id !== s.session) {
    s.session = m.session_id;
    out.push({ type: "session", id: m.session_id });
  } else if (m.type === "stream_event" && m.parent_tool_use_id === null) {
    const e = m.event;
    if (e.type === "message_start") s.message = e.message.id;
    if (e.type === "content_block_delta" && e.delta.type === "text_delta") {
      s.streamed.add(s.message);
      out.push({ type: "text", id: `${s.message}:${e.index}`, delta: e.delta.text });
    }
  } else if (m.type === "assistant" && m.parent_tool_use_id === null) {
    m.message.content.forEach((block, i) => {
      if (block.type === "text" && block.text && !s.streamed.has(m.message.id)) {
        out.push({ type: "text", id: `${m.message.id}:${i}`, delta: block.text });
      }
      if (block.type === "tool_use") {
        s.tools.set(block.id, block.name);
        out.push({
          type: "tool",
          id: block.id,
          name: block.name,
          state: "running",
          input: block.input,
        });
      }
    });
  } else if (m.type === "user" && m.parent_tool_use_id === null) {
    for (const block of Array.isArray(m.message.content) ? m.message.content : []) {
      if (block.type !== "tool_result") continue;
      out.push({
        type: "tool",
        id: block.tool_use_id,
        name: s.tools.get(block.tool_use_id) ?? "tool",
        state: block.is_error ? "failed" : "done",
        output: clip(textOf(block.content)),
      });
    }
  } else if (m.type === "result") {
    for (const [model, u] of Object.entries(m.modelUsage)) {
      out.push({
        type: "usage",
        model,
        inputTokens: u.inputTokens + u.cacheCreationInputTokens,
        outputTokens: u.outputTokens,
        cachedTokens: u.cacheReadInputTokens,
        costUsd: u.costUSD,
      });
    }
    const failed = m.subtype !== "success" || m.is_error;
    const error = m.subtype === "success" ? m.result : m.errors.join("\n") || m.subtype;
    s.done = true;
    out.push(
      s.stopped
        ? { type: "done", reason: "stopped" }
        : failed
          ? { type: "done", reason: "failed", error }
          : { type: "done", reason: "finished" },
    );
  }
  return out;
}

/** Events from two places (the SDK's messages, and its questions) as one stream. */
function channel<T>() {
  const items: T[] = [];
  let closed = false;
  let wake = () => {};
  return {
    push(item: T) {
      items.push(item);
      wake();
    },
    close() {
      closed = true;
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (items.length) yield items.shift() as T;
        if (closed) return;
        await new Promise<void>((r) => {
          wake = r;
        });
      }
    },
  };
}

/**
 * The Claude agent. `program` is the user's `claude`; without it, the one on
 * the PATH. The SDK's own copy isn't installed (it's about 400 MB). `tap`
 * sees every message as the SDK gave it, for recording a turn.
 */
export function claude(o: { program?: string; tap?: (m: SDKMessage) => void } = {}): Agent {
  return {
    id: "claude",
    name: "Claude",
    start: (start) => {
      let session = start.resume;
      let asked = 0;
      let running: { query: Query; seen: Seen } | undefined;
      const waiting = new Map<string, (a: Answer) => void>();
      const refuse = () => {
        for (const answer of waiting.values()) answer({ allow: false });
      };

      const s: Session = {
        async *send(turn) {
          const program = o.program ?? Bun.which("claude");
          if (!program) {
            yield {
              type: "done",
              reason: "failed",
              error:
                "Claude isn't installed on this computer. Install Claude Code, then try again.",
            };
            return;
          }
          let sdk: typeof import("@anthropic-ai/claude-agent-sdk");
          try {
            sdk = await import("@anthropic-ai/claude-agent-sdk");
          } catch (e) {
            yield {
              type: "done",
              reason: "failed",
              error: `Claude's SDK couldn't be loaded: ${(e as Error).message}`,
            };
            return;
          }

          const out = channel<AgentEvent>();
          const state = seen(session);
          let over = () => {};
          const turnOver = new Promise<void>((r) => {
            over = r;
          });
          // The SDK takes questions back only while its input is open, so it stays open for the whole turn.
          const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
            yield {
              type: "user",
              message: { role: "user", content: promptOf(turn) },
              parent_tool_use_id: null,
            };
            await turnOver;
          })();
          const canUseTool: CanUseTool = (tool, input, { title }) =>
            new Promise((resolve) => {
              const id = `q${++asked}`;
              waiting.set(id, (a) => {
                waiting.delete(id);
                resolve(
                  a.allow
                    ? { behavior: "allow", updatedInput: a.input ?? input }
                    : { behavior: "deny", message: a.message ?? "The user said no." },
                );
              });
              out.push({
                type: "question",
                id,
                title: title ?? `Claude wants to use ${tool}`,
                tool,
                input,
              });
            });

          const query = sdk.query({
            prompt,
            options: {
              cwd: start.dir,
              resume: session,
              model: start.model,
              effort: start.effort,
              pathToClaudeCodeExecutable: program,
              includePartialMessages: true,
              // Edits inside the thread's folder go ahead: every one is a version the user can go back from.
              permissionMode: "acceptEdits",
              canUseTool,
              mcpServers: start.servers,
              // The tools the workspace itself hands over need no question.
              allowedTools: Object.keys(start.servers ?? {}).map((name) => `mcp__${name}`),
            },
          });
          running = { query, seen: state };

          (async () => {
            let error: string | undefined;
            try {
              for await (const m of query) {
                o.tap?.(m);
                for (const e of claudeEvents(m, state)) out.push(e);
                if (state.done) break;
              }
            } catch (e) {
              error = (e as Error).message;
            }
            if (!state.done) {
              out.push(
                state.stopped
                  ? { type: "done", reason: "stopped" }
                  : {
                      type: "done",
                      reason: "failed",
                      error: error ?? "Claude stopped before it finished.",
                    },
              );
            }
            session = state.session ?? session;
            running = undefined;
            refuse();
            over();
            query.close();
            out.close();
          })();

          yield* out;
        },
        answer: (question, answer) => waiting.get(question)?.(answer),
        stop: () => {
          if (!running) return;
          const { query, seen: state } = running;
          state.stopped = true;
          refuse();
          // Asked to stop first; closed if it hasn't by then, which ends the turn either way.
          query
            .interrupt()
            .catch(() => {})
            .finally(() => setTimeout(() => query.close(), 2000));
        },
      };
      return s;
    },
  };
}
