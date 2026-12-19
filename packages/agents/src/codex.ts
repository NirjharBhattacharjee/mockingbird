import { connect, type Handlers, type Obj, obj, type Peer, RpcError, str } from "./jsonrpc.ts";
import {
  type Agent,
  type AgentEvent,
  type Answer,
  channel,
  clip,
  type Effort,
  promptOf,
  type Session,
  type StartOptions,
} from "./types.ts";

/**
 * Codex, through the user's own `codex app-server` (#467): JSON-RPC over
 * stdin and stdout, one message a line, as `codex app-server generate-ts`
 * describes it (0.179). One program runs for the whole session; Codex keeps
 * each thread on disk, so a new program can resume one. It asks before a
 * command or an edit under the user's own approval settings, and each ask is
 * a question in the conversation, answered for that one time only.
 */

type ToolState = "running" | "done" | "failed";
const STATES: Record<string, ToolState> = {
  inProgress: "running",
  completed: "done",
  failed: "failed",
  declined: "failed",
};

/** A thread item that is a tool, as the tool event it stands for. Messages, thoughts and plans are none. */
export function codexTool(item: unknown): Extract<AgentEvent, { type: "tool" }> | undefined {
  const i = obj(item);
  const id = str(i.id);
  if (!id) return undefined;
  const state = STATES[str(i.status) ?? ""] ?? "running";
  const ended = state !== "running";
  const text = (t: string | undefined) => (ended && t ? { output: clip(t) } : {});
  const base = { type: "tool" as const, id, state };
  switch (i.type) {
    case "commandExecution":
      return {
        ...base,
        name: "command",
        input: { command: i.command, cwd: i.cwd },
        ...text(str(i.aggregatedOutput)),
      };
    case "fileChange": {
      const changes = (Array.isArray(i.changes) ? i.changes : []).map(obj);
      return {
        ...base,
        name: "edit",
        input: { files: changes.map((c) => c.path) },
        ...text(changes.map((c) => str(c.diff) ?? "").join("\n")),
      };
    }
    case "mcpToolCall": {
      // Named as Claude names them, so the conversation labels mockingbird's tools the same way.
      const shown = (
        Array.isArray(obj(i.result).content) ? obj(i.result).content : []
      ) as unknown[];
      const out = shown
        .map((c) => (obj(c).type === "text" ? (str(obj(c).text) ?? "") : ""))
        .join("");
      return {
        ...base,
        name: `mcp__${str(i.server)}__${str(i.tool)}`,
        input: i.arguments,
        ...text(str(obj(i.error).message) ?? out),
      };
    }
    case "dynamicToolCall":
      return { ...base, name: str(i.tool) ?? "tool", input: i.arguments };
    case "webSearch":
      return { ...base, name: "web search", input: { query: i.query } };
    default:
      return undefined;
  }
}

/** Codex's efforts stop at `xhigh`. */
const EFFORT: Record<Effort, string> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "xhigh",
};

/** The three requests that ask before something runs, and the answers each takes. */
const ASKS: Record<string, { tool: string; yes(p: Obj): unknown; no: unknown; stop: unknown }> = {
  "item/commandExecution/requestApproval": {
    tool: "command",
    yes: () => ({ decision: "accept" }),
    no: { decision: "decline" },
    stop: { decision: "cancel" },
  },
  "item/fileChange/requestApproval": {
    tool: "edit",
    yes: () => ({ decision: "accept" }),
    no: { decision: "decline" },
    stop: { decision: "cancel" },
  },
  // ponytail: the narrowest grant there is lasts the turn; a yes asks again next turn.
  "item/permissions/requestApproval": {
    tool: "permissions",
    yes: (p) => ({ permissions: obj(p.permissions), scope: "turn" }),
    no: { permissions: {}, scope: "turn" },
    stop: { permissions: {}, scope: "turn" },
  },
};

type Live = {
  out: ReturnType<typeof channel<AgentEvent>>;
  /** The turn's id once Codex has given it: notifications for any other are dropped. */
  id?: string;
  /** Notifications that arrived before `turn/start` answered with the id, to be told apart once it has. */
  early?: [string, unknown][];
  tools: Map<string, string>;
  end(e: AgentEvent): void;
};

/** Codex, started as `command app-server`. `command` is looked up on the PATH each time it's started. */
export function codex(o: { command?: string; args?: string[] } = {}): Agent {
  const command = o.command ?? "codex";
  const args = o.args ?? ["app-server"];
  const name = "Codex";
  const failed = (error: string): AgentEvent => ({ type: "done", reason: "failed", error });
  const why = (e: unknown, started: boolean) => {
    if (!(e instanceof RpcError)) {
      return started
        ? `${name} stopped before it finished. Send your message again.`
        : `${name} couldn't start. Run ${command} in a terminal once to check it works, then try again.`;
    }
    const line = e.message.split("\n")[0]?.trim();
    return `${name} ran into a problem and couldn't finish. Send your message again.${line ? ` It said: ${clip(line, 300)}` : ""}`;
  };

  return {
    id: "codex",
    name,
    start: (start: StartOptions) => {
      let thread = start.resume;
      let peer: Peer | undefined;
      let turn: Live | undefined;
      let stopped = false;
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      let asked = 0;
      const waiting = new Map<string, (a?: Answer) => void>();
      const cancelWaiting = () => {
        for (const answer of [...waiting.values()]) answer();
      };
      /** Whether a message is about the turn that's running. `turn/completed` names it in `turn`. */
      const ours = (p: Obj) =>
        turn !== undefined &&
        p.threadId === thread &&
        (turn.id === undefined || (p.turnId ?? obj(p.turn).id) === turn.id);

      const ask = (method: string, p: Obj): Promise<unknown> => {
        const kind = ASKS[method] as (typeof ASKS)[string];
        const t = turn;
        if (!t || stopped || !ours(p)) return Promise.resolve(kind.stop);
        const tool = t.tools.get(str(p.itemId) ?? "") ?? kind.tool;
        const input: Obj = {};
        for (const k of ["command", "cwd", "reason", "grantRoot", "permissions"]) {
          if (p[k] != null) input[k] = p[k];
        }
        return new Promise((resolve) => {
          const id = `q${++asked}`;
          waiting.set(id, (a) => {
            waiting.delete(id);
            resolve(!a ? kind.stop : a.allow ? kind.yes(p) : kind.no);
          });
          t.out.push({ type: "question", id, title: `${name} wants to use ${tool}`, tool, input });
        });
      };

      const on: Handlers = {
        notify(method, params) {
          const p = obj(params);
          const t = turn;
          if (t?.early) return void t.early.push([method, params]);
          if (!t || !ours(p)) return;
          if (method === "item/agentMessage/delta") {
            const delta = str(p.delta);
            if (delta) t.out.push({ type: "text", id: str(p.itemId) ?? "text", delta });
          } else if (method === "item/started" || method === "item/completed") {
            const e = codexTool(p.item);
            if (!e) return;
            t.tools.set(e.id, e.name);
            t.out.push(e);
          } else if (method === "turn/completed") {
            const done = obj(p.turn);
            const status = str(done.status);
            const said = str(obj(done.error).message)?.split("\n")[0]?.trim();
            t.end(
              status === "interrupted" || stopped
                ? { type: "done", reason: "stopped" }
                : status === "failed"
                  ? failed(
                      `${name} ran into a problem and couldn't finish.${said ? ` It said: ${clip(said, 300)}` : ""}`,
                    )
                  : { type: "done", reason: "finished" },
            );
          }
        },
        request: (method, params) =>
          method in ASKS
            ? ask(method, obj(params))
            : Promise.reject(new Error(`mockingbird doesn't do ${method}`)),
      };

      /** Starts the program and opens the thread: the one to resume if Codex still has it, or a new one. */
      async function open(program: string): Promise<Peer> {
        const p = connect([program, ...args], start.dir, on);
        peer = p;
        p.exited.then(() => {
          if (peer === p) peer = undefined;
          turn?.end(stopped ? { type: "done", reason: "stopped" } : failed(why(null, true)));
        });
        try {
          await p.request("initialize", {
            clientInfo: { name: "mockingbird", title: "mockingbird", version: "1" },
            capabilities: null,
          });
          p.notify("initialized", undefined);
          // Dotted keys add to the user's own servers; one of theirs with the same name is replaced.
          const config: Obj = {};
          for (const [key, s] of Object.entries(start.servers ?? {})) {
            config[`mcp_servers.${key}`] = {
              command: s.command,
              args: s.args ?? [],
              env: s.env ?? {},
            };
          }
          const place = {
            cwd: start.dir,
            config,
            ...(start.model && { model: start.model }),
            ...(start.instructions && { developerInstructions: start.instructions }),
          };
          if (thread) {
            try {
              await p.request("thread/resume", { threadId: thread, excludeTurns: true, ...place });
              return p;
            } catch (e) {
              // Codex answers "no rollout found" when it no longer has the thread: a new one
              // starts. Any other failure is the turn's, with Codex's own words.
              if (!(e instanceof RpcError && /no rollout/i.test(e.message))) throw e;
            }
          }
          thread = str(obj(obj(await p.request("thread/start", place)).thread).id);
          if (!thread) throw new Error("no thread");
          return p;
        } catch (e) {
          p.close();
          if (peer === p) peer = undefined;
          throw e;
        }
      }

      async function run(t: Live, text: string): Promise<void> {
        const program = Bun.which(command);
        if (!program)
          return t.end(
            failed(`${name} isn't installed on this computer. Install it, then try again.`),
          );
        let started = false;
        try {
          const p = peer ?? (await open(program));
          started = true;
          if (thread) t.out.push({ type: "session", id: thread });
          if (stopped) return t.end({ type: "done", reason: "stopped" });
          t.early = [];
          const answer = await p.request("turn/start", {
            threadId: thread,
            input: [{ type: "text", text, text_elements: [] }],
            ...(start.effort && { effort: EFFORT[start.effort] }),
          });
          t.id = str(obj(obj(answer).turn).id);
          const early = t.early;
          t.early = undefined;
          for (const [method, params] of early) on.notify(method, params);
          if (stopped) s.stop();
        } catch (e) {
          t.end(stopped ? { type: "done", reason: "stopped" } : failed(why(e, started)));
        }
      }

      const s: Session = {
        async *send(t) {
          stopped = false;
          const out = channel<AgentEvent>();
          let ended = false;
          const mine: Live = {
            out,
            tools: new Map(),
            end(e) {
              if (ended) return;
              ended = true;
              clearTimeout(giveUp);
              giveUp = undefined;
              cancelWaiting();
              if (turn === mine) turn = undefined;
              out.push(e);
              out.close();
            },
          };
          turn = mine;
          run(mine, promptOf(t));
          try {
            yield* out;
          } finally {
            // A reader that left early would leave Codex working with nobody listening.
            if (turn === mine) s.stop();
          }
        },
        answer: (question, answer) => waiting.get(question)?.(answer),
        stop() {
          stopped = true;
          cancelWaiting();
          const t = turn;
          const p = peer;
          if (!t || !p) return;
          // Still starting, there's no turn to interrupt yet: `run` stops it once there is.
          if (t.id !== undefined) {
            p.request("turn/interrupt", { threadId: thread, turnId: t.id }).catch(() => {});
          }
          // A turn that hasn't ended two seconds on, or a program still starting, ends with the program.
          giveUp ??= setTimeout(() => p.close(), 2000);
        },
        close() {
          s.stop();
          peer?.close();
          peer = undefined;
        },
      };
      return s;
    },
  };
}
