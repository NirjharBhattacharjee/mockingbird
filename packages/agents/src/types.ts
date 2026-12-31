/**
 * One interface for every agent the workspace can talk to (#374). An agent
 * is a CLI the user installed; a driver starts it in a thread's folder and
 * turns what it says into the events below. Nothing outside this package
 * knows which agent it's talking to.
 */

/** What the user sends: their words, and files they attached, by path. */
export type Turn = { text: string; files?: string[] };

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type AgentEvent =
  /** The id to resume this conversation with, once the agent has given one. */
  | { type: "session"; id: string }
  /** More of the reply. Pieces with the same `id` are one run of text. */
  | { type: "text"; id: string; delta: string }
  /**
   * A tool the agent used: `running` when it starts, then `done` or `failed`
   * with the same `id`. A turn that's stopped or fails can end with a tool
   * still `running`: the turn's `done` is that tool's end too.
   */
  | {
      type: "tool";
      id: string;
      name: string;
      state: "running" | "done" | "failed";
      input?: unknown;
      output?: string;
    }
  /**
   * Something only the user can answer. The turn waits for `Session.answer`.
   * `tool` is the tool that wants to run, or empty for a plain yes-or-no
   * question, which `title` asks.
   */
  | { type: "question"; id: string; title: string; tool: string; input: Record<string, unknown> }
  /**
   * What the session has used so far on one model: totals, not this turn's
   * share. A session that's carried on in a new process may count on from
   * where it was or start again from zero, and whoever adds these up has to
   * allow for both.
   */
  | {
      type: "usage";
      model: string;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      costUsd?: number;
    }
  /**
   * What the agent passed on about the user's plan with its provider, when it
   * says anything. It's shown to the user and nothing in mockingbird acts on it.
   * `window` is the agent's own word for which limit, such as `five_hour`.
   * `used` is how much of it is gone, from 0 to 1. `resetsAt` is ms since the epoch.
   */
  | {
      type: "limit";
      state: "ok" | "near" | "reached";
      window?: string;
      used?: number;
      resetsAt?: number;
    }
  /** The turn is over. Always the last event of a turn. */
  | { type: "done"; reason: "finished" | "stopped" | "failed"; error?: string };

/** The user's answer: yes (with the tool's input changed, if they changed it) or no. */
export type Answer =
  | { allow: true; input?: Record<string, unknown> }
  | { allow: false; message?: string };

export type Session = {
  /** Sends one turn. Its events end with `done`. One turn at a time. */
  send(turn: Turn): AsyncIterable<AgentEvent>;
  /** Answers the question with this id. An id nobody is waiting on is ignored. */
  answer(question: string, answer: Answer): void;
  /** Stops the turn that's running. It still ends with `done`. */
  stop(): void;
  /** Ends a program the session keeps between turns, when it keeps one. The session isn't used again. */
  close?(): void;
};

/** A program the agent may start for its tools, such as `mockingbird mcp`. */
export type ToolServer = { command: string; args?: string[]; env?: Record<string, string> };

export type StartOptions = {
  /** The folder the agent works in: a thread's. */
  dir: string;
  /** A `session` event's id, to carry a conversation on. */
  resume?: string;
  model?: string;
  effort?: Effort;
  /** The tool servers the agent works with. A copy of one the user set up themselves is left out where the agent allows it. */
  servers?: Record<string, ToolServer>;
  /** Added to the agent's own instructions: where it is and who it's talking to. */
  instructions?: string;
  /** The PATH for the agent and what it runs, when not the engine's own. */
  path?: string;
};

export type Agent = {
  /** Stable, for settings and storage: `claude`. */
  id: string;
  /** What the user sees: `Claude`. */
  name: string;
  start(o: StartOptions): Session;
};

/** The turn as one prompt: the words, then each attached file by path, which every agent can read. */
export function promptOf(turn: Turn): string {
  if (!turn.files?.length) return turn.text;
  return `${turn.text}\n\nAttached files:\n${turn.files.map((f) => `- ${f}`).join("\n")}`;
}

/** Long tool output is cut for the conversation; the agent saw all of it. */
export const clip = (text: string, max = 4000) =>
  text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text;

/** Events from two places (what the agent says, and what it asks) as one stream. */
export function channel<T>() {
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
