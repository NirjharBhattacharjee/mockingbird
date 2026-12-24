import { connect, type Handlers, type Obj, obj, type Peer, RpcError, str } from "./jsonrpc.ts";
import {
  type Agent,
  type AgentEvent,
  type Answer,
  channel,
  clip,
  promptOf,
  type Session,
  type Turn,
} from "./types.ts";

/**
 * Any agent that speaks the Agent Client Protocol (#390): Gemini CLI,
 * OpenCode, and whatever comes next. The driver starts the user's own
 * program in the thread's folder and talks to it over stdin and stdout. We
 * say we can't read or write files for it and have no terminal, so it uses
 * its own tools, with the permissions the user gave it.
 */

type ToolState = "running" | "done" | "failed";
const STATES: Record<string, ToolState> = {
  pending: "running",
  in_progress: "running",
  completed: "done",
  failed: "failed",
};

/** What a turn's updates so far have told us. */
export type Seen = {
  /** Counts the tools so far, so text after a tool is a run of its own. */
  run: number;
  tools: Map<string, { name: string; state: ToolState }>;
};
export const seen = (): Seen => ({ run: 0, tools: new Map() });

/** What a tool gave back, as text: what it showed, or else what it returned. */
function outputOf(u: Obj): string | undefined {
  const shown = (Array.isArray(u.content) ? u.content : [])
    .map((c) => obj(obj(c).content))
    .map((c) => (c.type === "text" ? (str(c.text) ?? "") : ""))
    .join("");
  const text = shown || str(u.rawOutput) || str(obj(u.rawOutput).output);
  return text ? clip(text) : undefined;
}

/**
 * One `session/update` as the events it stands for. Thoughts, plans and
 * any kind we don't know are no events.
 */
export function acpEvents(update: unknown, s: Seen): AgentEvent[] {
  const u = obj(update);
  if (u.sessionUpdate === "agent_message_chunk") {
    const content = obj(u.content);
    const delta = content.type === "text" ? str(content.text) : undefined;
    return delta ? [{ type: "text", id: `${str(u.messageId) ?? "text"}:${s.run}`, delta }] : [];
  }
  if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return [];
  const id = str(u.toolCallId);
  if (!id) return [];
  const before = s.tools.get(id);
  if (!before) s.run++;
  // The first title names the tool. A later one can be a path, or a sentence about this one call.
  const name = before?.name ?? str(u.title) ?? str(u.kind) ?? "tool";
  const state = STATES[str(u.status) ?? ""] ?? before?.state ?? "running";
  s.tools.set(id, { name, state });
  const output = state === "running" ? undefined : outputOf(u);
  return [
    {
      type: "tool",
      id,
      name,
      state,
      ...(u.rawInput !== undefined && { input: u.rawInput }),
      ...(output !== undefined && { output }),
    },
  ];
}

/** The protocol's codes for "sign in first" and "there's no such thing". */
const AUTH = -32000;
const NOT_FOUND = -32002;
/** How long an agent has to be quiet after a load for its playback to be over, in ms. */
const QUIET = 100;
const CANCELLED = { outcome: { outcome: "cancelled" } };

/**
 * An agent that speaks the protocol. `command` is looked up on the PATH each
 * turn, so an agent installed while mockingbird is open works straight away.
 */
export function acp(o: { id: string; name: string; command: string; args?: string[] }): Agent {
  /** Why a turn failed, as a sentence the user can act on. `started` is whether the session was open. */
  const why = (e: unknown, started: boolean): string => {
    if (!(e instanceof RpcError)) {
      return started
        ? `${o.name} stopped before it finished. Send your message again.`
        : `${o.name} couldn't start. Run ${o.command} in a terminal once to check it works, then try again.`;
    }
    // Its own words, first line only, unless they only say what ours already do.
    const line = e.message.split("\n")[0]?.trim() ?? "";
    const bare = !line || /^authentication required\.?$/i.test(line);
    const said = bare ? "" : ` It said: ${clip(line, 300)}`;
    if (e.code !== AUTH) {
      return `${o.name} ran into a problem and couldn't finish. Send your message again.${said}`;
    }
    // Signing in again helps only when the agent's own words are about signing in. A
    // refusal of the account or the client isn't fixed by it, so those words stand alone (#417).
    return bare ||
      /\b(sign(ed|ing)?|log(ged|ging)?)[ -]?in\b|\bauthenticat|\bcredential/i.test(line)
      ? `${o.name} couldn't sign in. Run ${o.command} in a terminal once to sign in, then try again.${said}`
      : `${o.name} couldn't go on.${said}`;
  };

  return {
    id: o.id,
    name: o.name,
    start: (start) => {
      let session = start.resume;
      let peer: Peer | undefined;
      /** Whether the agent can pick a conversation up again in a new process. */
      let canLoad = false;
      /** A new session hasn't had its instructions yet. */
      let fresh = false;
      /** A load plays the old conversation back as updates, which were shown when they happened. */
      let replaying = false;
      /** When the last update of a load came. */
      let played = 0;
      let asked = 0;
      let turn: { out: ReturnType<typeof channel<AgentEvent>>; seen: Seen } | undefined;
      let stopped = false;
      let prompting = false;
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      /** How the turn ends when the agent would only take an answer that lasts. */
      let lasting: AgentEvent | undefined;
      const waiting = new Map<string, (a?: Answer) => void>();
      const cancelWaiting = () => {
        for (const answer of [...waiting.values()]) answer();
      };

      /** The agent asks to run a tool: a question for the user, answered with one of the options it gave. */
      const ask = (p: Obj): Promise<unknown> => {
        const t = turn;
        if (!t || stopped || p.sessionId !== session) return Promise.resolve(CANCELLED);
        const options = (Array.isArray(p.options) ? p.options : []).map(obj);
        // Only ever "this once", so one yes or no never becomes a standing one.
        const pick = (kind: "allow" | "reject") =>
          str(options.find((x) => x.kind === `${kind}_once`)?.optionId);
        const call = obj(p.toolCall);
        const tool =
          t.seen.tools.get(str(call.toolCallId) ?? "")?.name ?? str(call.title) ?? "a tool";
        return new Promise((resolve) => {
          const id = `q${++asked}`;
          waiting.set(id, (a) => {
            waiting.delete(id);
            const optionId = a && pick(a.allow ? "allow" : "reject");
            if (a && !optionId) {
              // It offered no "this once". The turn ends here, and says why.
              lasting = {
                type: "done",
                reason: "failed",
                error: `${o.name} would only take an answer that counts from now on, and mockingbird answers for one time only. Nothing was done with it, and the turn was ended.`,
              };
              s.stop();
            }
            resolve(optionId ? { outcome: { outcome: "selected", optionId } } : CANCELLED);
          });
          t.out.push({
            type: "question",
            id,
            title: `${o.name} wants to use ${tool}`,
            tool,
            input: obj(call.rawInput),
          });
        });
      };

      const on: Handlers = {
        notify(method, params) {
          const p = obj(params);
          if (replaying) played = performance.now();
          if (method !== "session/update" || replaying || !turn || p.sessionId !== session) return;
          for (const e of acpEvents(p.update, turn.seen)) turn.out.push(e);
        },
        request: (method, params) =>
          method === "session/request_permission"
            ? ask(obj(params))
            : Promise.reject(new Error(`mockingbird doesn't do ${method}`)),
      };

      /** Starts the program and opens the conversation: the one to resume if it can, or a new one. */
      async function open(program: string): Promise<Peer> {
        const p = connect([program, ...(o.args ?? [])], start.dir, on);
        peer = p;
        p.exited.then(() => {
          if (peer === p) peer = undefined;
        });
        try {
          // ponytail: no time limit on an agent that starts and then says nothing. Stop ends it.
          const hello = await p.request("initialize", {
            protocolVersion: 1,
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
            clientInfo: { name: "mockingbird", title: "mockingbird", version: "1" },
          });
          canLoad = obj(obj(hello).agentCapabilities).loadSession === true;
          const place = {
            cwd: start.dir,
            mcpServers: Object.entries(start.servers ?? {}).map(([name, s]) => ({
              name,
              command: s.command,
              args: s.args ?? [],
              env: Object.entries(s.env ?? {}).map(([name, value]) => ({ name, value })),
            })),
          };
          if (session && canLoad) {
            replaying = true;
            try {
              // An agent that no longer has the conversation doesn't always say so: OpenCode
              // answers "internal error", as it would for a passing fault. So a load that fails
              // any other way than "not found" is asked once more before a new one is started.
              for (let tries = 0; ; tries++) {
                try {
                  await p.request("session/load", { sessionId: session, ...place });
                  // Gemini CLI answers before it has played everything back (#920).
                  // ponytail: a pause longer than QUIET ends the wait early; the protocol has no end mark.
                  played = performance.now();
                  for (let left = QUIET; left > 0 && !stopped; ) {
                    await Bun.sleep(left);
                    left = played + QUIET - performance.now();
                  }
                  return p;
                } catch (e) {
                  if (!(e instanceof RpcError) || e.code === AUTH) throw e;
                  if (e.code === NOT_FOUND || tries === 1) break;
                }
              }
            } finally {
              replaying = false;
            }
          }
          session = str(obj(await p.request("session/new", place)).sessionId);
          if (!session) throw new Error("no session");
          fresh = true;
          return p;
        } catch (e) {
          p.close();
          if (peer === p) peer = undefined;
          throw e;
        }
      }

      async function run(t: Turn, out: { push(e: AgentEvent): void }): Promise<AgentEvent> {
        const program = Bun.which(o.command);
        if (!program) {
          return {
            type: "done",
            reason: "failed",
            error: `${o.name} isn't installed on this computer. Install it, then try again.`,
          };
        }
        let started = false;
        try {
          const p = peer ?? (await open(program));
          started = true;
          if (session) out.push({ type: "session", id: session });
          if (stopped) return { type: "done", reason: "stopped" };
          // The protocol has no place for instructions, so a new conversation's first message starts with them.
          const text = `${fresh && start.instructions ? `${start.instructions}\n\n` : ""}${promptOf(t)}`;
          prompting = true;
          const answer = await p.request("session/prompt", {
            sessionId: session,
            prompt: [{ type: "text", text }],
          });
          fresh = false;
          const cancelled = stopped || obj(answer).stopReason === "cancelled";
          return lasting ?? { type: "done", reason: cancelled ? "stopped" : "finished" };
        } catch (e) {
          if (lasting) return lasting;
          return stopped
            ? { type: "done", reason: "stopped" }
            : { type: "done", reason: "failed", error: why(e, started) };
        }
      }

      const s: Session = {
        async *send(t) {
          stopped = false;
          lasting = undefined;
          const out = channel<AgentEvent>();
          const mine = { out, seen: seen() };
          turn = mine;
          run(t, out).then((done) => {
            prompting = false;
            clearTimeout(giveUp);
            giveUp = undefined;
            cancelWaiting();
            turn = undefined;
            // ponytail: an agent that can load gets a new process each turn and plays the whole
            // conversation back into it, so none is left running between turns. Keep it for a
            // few idle minutes instead if starting it shows as a wait.
            if (canLoad) {
              peer?.close();
              peer = undefined;
            }
            out.push(done);
            out.close();
          });
          try {
            yield* out;
          } finally {
            // A reader that left early would leave the agent working with nobody listening.
            if (turn === mine) s.stop();
          }
        },
        answer: (question, answer) => waiting.get(question)?.(answer),
        stop() {
          stopped = true;
          cancelWaiting();
          if (!turn || !peer) return;
          const p = peer;
          // Still starting: there's no turn to cancel yet, so the program goes.
          if (!prompting) return p.close();
          p.notify("session/cancel", { sessionId: session });
          // An agent that doesn't end the turn within two seconds is ended, which ends it. A second
          // stop doesn't start the two seconds again.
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

export const gemini = () =>
  acp({ id: "gemini", name: "Gemini", command: "gemini", args: ["--acp"] });
export const opencode = () =>
  acp({ id: "opencode", name: "OpenCode", command: "opencode", args: ["acp"] });
