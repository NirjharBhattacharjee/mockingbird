import type {
  CanUseTool,
  OnElicitation,
  Options,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { NOTE, orAgain } from "./claude-lost.ts";
import { claudeProcess, type Running } from "./claude-process.ts";
import { agentEnv } from "./jsonrpc.ts";
import {
  type Agent,
  type AgentEvent,
  type Answer,
  channel,
  clip,
  promptOf,
  type Session,
} from "./types.ts";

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
  /** Runs of text that arrived whole, counted so two in one message stay apart. */
  whole: number;
  /** Tool calls by id, to name the tool when its result comes. */
  tools: Map<string, string>;
  stopped: boolean;
  done: boolean;
};

export const seen = (session?: string): Seen => ({
  session,
  message: "",
  streamed: new Set(),
  whole: 0,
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
    for (const block of m.message.content) {
      if (block.type === "text" && block.text && !s.streamed.has(m.message.id)) {
        out.push({ type: "text", id: `${m.message.id}:w${s.whole++}`, delta: block.text });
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
    }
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
  } else if (m.type === "rate_limit_event") {
    // Sent when the plan's state changes, for a claude.ai sign-in only. The SDK gives the
    // reset in seconds and the share used from 0 to 1 (read from Claude Code 2.1.337).
    const { status, rateLimitType, utilization, resetsAt } = m.rate_limit_info;
    out.push({
      type: "limit",
      state: status === "rejected" ? "reached" : status === "allowed_warning" ? "near" : "ok",
      ...(rateLimitType && { window: rateLimitType }),
      ...(utilization !== undefined && { used: utilization }),
      ...(resetsAt !== undefined && { resetsAt: resetsAt * 1000 }),
    });
  } else if (m.type === "result") {
    for (const [model, u] of Object.entries(m.modelUsage)) {
      // A turn that crashed can report zeros, which would wipe the totals so far.
      if (!u.inputTokens && !u.outputTokens && !u.cacheReadInputTokens) continue;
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

/**
 * Whether `tool` comes from a plugin's copy of the server `name` (#418). The
 * user's own Claude loads their plugins, and mockingbird's plugin carries an
 * engine of its own, started outside the thread and whatever version is
 * installed. A plugin's server is named `plugin_<plugin>_<server>`.
 */
export function copyOf(name: string, tool: string): boolean {
  const server = tool.slice(5, tool.indexOf("__", 5));
  return tool.startsWith("mcp__") && server.startsWith("plugin_") && server.endsWith(`_${name}`);
}

type StartQuery = typeof import("@anthropic-ai/claude-agent-sdk").query;

/**
 * The Claude agent. `program` is the user's `claude`; without it, the one on
 * the PATH. The SDK's own copy isn't installed (it's about 400 MB). `tap`
 * sees every message as the SDK gave it, for recording a turn. `query`
 * stands in for the SDK's own, for tests.
 */
export function claude(
  o: { program?: string; tap?: (m: SDKMessage) => void; query?: StartQuery } = {},
): Agent {
  return {
    id: "claude",
    name: "Claude",
    start: (start) => {
      let session = start.resume;
      let asked = 0;
      let running: { query: Running; seen: Seen } | undefined;
      /** A stop that came while the turn was still starting, before there was anything to stop. */
      let stopAsked = false;
      const waiting = new Map<string, (a: Answer) => void>();
      const refuse = () => {
        for (const answer of waiting.values()) answer({ allow: false });
      };

      const s: Session = {
        async *send(turn) {
          stopAsked = false;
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
          let startQuery: StartQuery;
          try {
            startQuery = o.query ?? (await import("@anthropic-ai/claude-agent-sdk")).query;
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
          const prompt = async function* (): AsyncGenerator<SDKUserMessage> {
            yield {
              type: "user",
              message: { role: "user", content: promptOf(turn) },
              parent_tool_use_id: null,
            };
            await turnOver;
          };
          /** Puts a question to the user and waits for the answer. */
          const ask = (
            signal: AbortSignal,
            q: { title: string; tool: string; input: Record<string, unknown> },
          ) =>
            new Promise<Answer>((resolve) => {
              const id = `q${++asked}`;
              // The SDK can take a question back; then nobody is left to hear the answer.
              signal.addEventListener("abort", () => waiting.get(id)?.({ allow: false }));
              waiting.set(id, (a) => {
                waiting.delete(id);
                resolve(a);
              });
              out.push({ type: "question", id, ...q });
            });
          // The tools the workspace itself hands over need no question.
          const names = Object.keys(start.servers ?? {});
          const own = names.map((name) => `mcp__${name}__`);
          const canUseTool: CanUseTool = async (tool, input, { title, signal }) => {
            const copy = names.find((name) => copyOf(name, tool));
            if (copy) {
              return {
                behavior: "deny",
                message: `That's another copy of ${copy}'s tools, which doesn't work in this conversation. Use the ones named mcp__${copy}__.`,
              };
            }
            if (own.some((prefix) => tool.startsWith(prefix))) {
              return { behavior: "allow", updatedInput: input };
            }
            const a = await ask(signal, {
              title: title ?? `Claude wants to use ${tool}`,
              tool,
              input,
            });
            return a.allow
              ? { behavior: "allow", updatedInput: a.input ?? input }
              : { behavior: "deny", message: a.message ?? "The user said no." };
          };
          // A tool's own yes-or-no question for the user, such as mockingbird's "is this look approved?".
          const onElicitation: OnElicitation = async (request, { signal }) => {
            if (request.mode === "url") return { action: "decline" };
            // mockingbird's look question names its look's file stem, never shown, so the page can show its board.
            const look = request.requestedSchema?.["x-mockingbird-look"];
            const input = typeof look === "string" ? { look } : {};
            const a = await ask(signal, { title: request.message, tool: "", input });
            return a.allow ? { action: "accept", content: {} } : { action: "decline" };
          };

          const options: Options = {
            cwd: start.dir,
            env: agentEnv(start),
            resume: session,
            model: start.model,
            effort: start.effort,
            pathToClaudeCodeExecutable: program,
            includePartialMessages: true,
            // Edits inside the thread's folder go ahead: every one is a version the user can go back from.
            permissionMode: "acceptEdits",
            canUseTool,
            onElicitation,
            mcpServers: start.servers,
            // A whole server's tools are left out by its name alone. Leaving them out, not only
            // refusing them, matters: the user's settings may allow them, and then nobody is asked.
            disallowedTools: names.map((name) => `mcp__plugin_${name}_${name}`),
            // And their engine isn't started at all: it would sit beside the workspace's own for
            // the whole turn (#1358). The rest of the plugin, its skills included, stays.
            settings: {
              deniedMcpServers: names.map((name) => ({ serverName: `plugin:${name}:${name}` })),
            },
            ...(start.instructions && {
              systemPrompt: {
                type: "preset" as const,
                preset: "claude_code" as const,
                append: start.instructions,
              },
            }),
          };
          const begin = () => {
            const run = claudeProcess();
            const mine = { ...options, spawnClaudeCodeProcess: run.start };
            return run.explained(startQuery({ prompt: prompt(), options: mine }));
          };
          let query = begin();
          running = { query, seen: state };
          if (stopAsked) s.stop();

          const again = () => {
            if (state.stopped) return;
            out.push(NOTE);
            options.resume = undefined;
            query = begin();
            running = { query, seen: state };
            return query;
          };
          void (async () => {
            let error: string | undefined;
            try {
              for await (const m of orAgain(query, again)) {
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
            if (running?.query === query) running = undefined;
            refuse();
            over();
            query.close();
            out.close();
          })();

          try {
            yield* out;
          } finally {
            // A reader that left early would leave Claude working with nobody listening.
            if (running?.query === query) s.stop();
          }
        },
        answer: (question, answer) => waiting.get(question)?.(answer),
        stop: () => {
          stopAsked = true;
          if (!running) return;
          const { query, seen: state } = running;
          state.stopped = true;
          refuse();
          // Asked to stop first; closed two seconds on whether or not it answered, which ends the turn either way.
          query.interrupt().catch(() => {});
          setTimeout(() => query.close(), 2000);
        },
      };
      return s;
    },
  };
}
