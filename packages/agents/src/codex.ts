import { ASKS } from "./codex-asks.ts";
import { codexTool } from "./codex-items.ts";
import {
  agentEnv,
  connect,
  type Handlers,
  type Obj,
  obj,
  type Peer,
  RpcError,
  str,
} from "./jsonrpc.ts";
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
 * a question in the conversation, answered for that one time only; so are a
 * tool server's questions and Codex's own (#701).
 */

/** Codex's efforts stop at `xhigh`. */
const EFFORT: Record<Effort, string> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "xhigh",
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
        // A tool server's question that Codex couldn't tie to a turn belongs to the one running.
        if (!t || stopped || !ours({ ...p, turnId: p.turnId ?? t.id })) {
          return Promise.resolve(kind.stop);
        }
        const q = kind.ask(p, (item) => t.tools.get(item));
        if (!q) {
          const line = kind.aside?.(p);
          if (line) t.out.push({ type: "text", id: `aside${++asked}`, delta: `${line}\n\n` });
          return Promise.resolve(kind.no(p));
        }
        return new Promise((resolve) => {
          const id = `q${++asked}`;
          waiting.set(id, (a) => {
            waiting.delete(id);
            resolve(!a ? kind.stop : a.allow ? kind.yes(p, a) : kind.no(p, a.message));
          });
          t.out.push({ type: "question", id, ...q });
        });
      };
      /** Asks Codex to stop a turn it has given an id. */
      const interrupt = (t: Live) => {
        if (t.id === undefined) return;
        peer?.request("turn/interrupt", { threadId: thread, turnId: t.id }).catch(() => {});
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
            const e = codexTool(p.item, method === "item/completed");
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
        const p = connect([program, ...args], start.dir, on, agentEnv(start));
        peer = p;
        void p.exited.then(() => {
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
              // A day. Codex cuts a call off after a minute, or five, and a long render or one
              // that waits its turn (#1360) takes more. Stopping the turn still stops it.
              tool_timeout_sec: 86_400,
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
          // Stopped, or another turn sent, while it was starting.
          if (stopped || turn !== t) return t.end({ type: "done", reason: "stopped" });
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
          if (turn !== t) interrupt(t);
          else if (stopped) s.stop();
        } catch (e) {
          t.end(stopped ? { type: "done", reason: "stopped" } : failed(why(e, started)));
        }
      }

      const s: Session = {
        async *send(t) {
          // One turn at a time: one still running is stopped and ended now. Its end clears the
          // timer a stop before set, which would otherwise end the program under the new turn.
          const before = turn;
          if (before) {
            interrupt(before);
            before.end({ type: "done", reason: "stopped" });
          }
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
          void run(mine, promptOf(t));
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
          interrupt(t);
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
