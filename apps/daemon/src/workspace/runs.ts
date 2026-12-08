import type { Agent, AgentEvent, Effort, Session, ToolServer } from "@mockingbird/agents";
import type { Workspace, WorkspaceThread } from "@mockingbird/store";
import { saveVersion } from "@mockingbird/versions";
import type { Answer, Item, Send, ServerMessage } from "@mockingbird/wire";

/**
 * A thread's turns (#376): the agent's events become the conversation's
 * items, kept in workspace.db and sent to every page watching the thread.
 * Item ids carry the turn's number, so an agent that numbers its runs of
 * text from one every turn can't overwrite an earlier turn's.
 */

const GIT_WORDS = /\b(git|commit|branch|merge|sha|worktree|repository)\b/i;

/** An error as a sentence the user can act on, never in version-control words. */
export function sentence(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/inside another repository/.test(message)) {
    return "That folder is already kept by another versioning tool, so it can't be a project. Pick a folder outside it.";
  }
  if (GIT_WORDS.test(message)) {
    return "mockingbird couldn't keep versions there. Run `mockingbird doctor` to see what's missing.";
  }
  return message;
}

/** Why a turn failed, as the agent put it, unless it put it in version-control words. */
const agentError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return GIT_WORDS.test(message)
    ? "The agent ran into a problem it didn't explain in plain words. Send your message again, or ask it what went wrong."
    : message;
};

/** A request the user can fix, with the sentence that says how. */
export class Refuse extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Context = {
  ws: Workspace;
  agents: Agent[];
  servers: Record<string, ToolServer>;
  /** Sends a message to every page watching `thread`. */
  publish(thread: string, m: ServerMessage): void;
  /** A project or thread row changed: every page gets the state again. */
  changed(): void;
};

type TextItem = Extract<Item, { kind: "text" }>;
type Turn = {
  n: number;
  /** Text still being written, with when it was last saved and whether it has more since. */
  texts: Map<string, { item: TextItem; saved: number; dirty: boolean }>;
  tools: Map<string, Item>;
  /** Questions waiting: the item's id to the agent's own id for it. */
  questions: Map<string, string>;
  over: Promise<void>;
};
type Live = { session?: Session; turn?: Turn };

/**
 * What every agent is told about where it is. The people it talks to edit
 * video and may never have heard of version control, and the thread's
 * folder is kept by mockingbird, so the agent must leave that alone.
 */
const INSTRUCTIONS = `You are working inside mockingbird's workspace, in a folder that belongs to one conversation about the user's video project.
- The user edits video and may not be technical. Talk about their video in plain words. Never mention git, commits, branches, merges, worktrees or repositories, and don't show file-system paths unless they ask where something is.
- mockingbird saves a version of the project after every change and lets the user go back. Never run git commands and never touch the .git entry in this folder.
- Edit and render with mockingbird's tools (their names start with mcp__mockingbird__). The project files are under videos/, and the user's footage and assets are under footage/ and assets/. Don't change or delete the files in footage/ or assets/.
- Each video is a project file, videos/<name>/project.json. Make every change to a video in its project file with the edit tool, and render that project file, never a footage file on its own. The app shows the user the project's timeline, what each change did and the renders made beside the project file, so work done any other way is invisible to them.
- The user watches your renders in the app, beside this conversation. After an edit, render a quick draft of the project (render with draft: true) unless they said not to, and say in one sentence what changed. Don't tell them where a render's file is.
- When you need a decision from the user, ask one short question.`;

/** A thread's title from what the user wrote: the first line, cut at a word when it's long. */
export function titleOf(text: string, max = 60): string {
  const line = text.trim().split("\n")[0]?.replace(/\s+/g, " ") ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max)}…`;
}

/** How often text still arriving is saved, in ms: a crash loses at most this much of it. */
const SAVE_EVERY = 500;

export function runs(ctx: Context) {
  const { ws } = ctx;
  const live = new Map<string, Live>();
  let closing = false;
  const of = (id: string): Live => {
    const l = live.get(id) ?? {};
    live.set(id, l);
    return l;
  };

  const agent = (row: WorkspaceThread): Agent => {
    const a = ctx.agents.find((a) => a.id === row.agent);
    if (!a) throw new Refuse(400, "This thread's agent isn't available. Pick another one.");
    return a;
  };

  const put = (thread: string, item: Item) => {
    ws.putItem(thread, item);
    ctx.publish(thread, { type: "item", thread, item });
  };

  const saveTexts = (thread: string, t: Turn, all: boolean) => {
    const now = Date.now();
    for (const [id, x] of t.texts) {
      if (x.dirty && (all || now - x.saved >= SAVE_EVERY)) {
        ws.putItem(thread, x.item);
        x.saved = now;
        x.dirty = false;
      }
      if (all) t.texts.delete(id);
    }
  };

  /** Answers every question still waiting with no, as the agent took it when the turn ended. */
  const refuseWaiting = (thread: string, ids: Iterable<string>) => {
    const wanted = new Set(ids);
    for (const item of ws.items(thread) as Item[]) {
      if (item.kind === "question" && !item.answer && wanted.has(item.id)) {
        put(thread, { ...item, answer: { allow: false } });
      }
    }
  };

  function event(row: WorkspaceThread, t: Turn, e: AgentEvent): Item | undefined {
    const id = `${t.n}:${"id" in e ? e.id : ""}`;
    if (e.type === "text") {
      const open = t.texts.get(id);
      if (!open) {
        const item: TextItem = { id, at: Date.now(), kind: "text", text: e.delta };
        t.texts.set(id, { item, saved: Date.now(), dirty: false });
        put(row.id, item);
      } else {
        open.item = { ...open.item, text: open.item.text + e.delta };
        open.dirty = true;
        ctx.publish(row.id, { type: "delta", thread: row.id, id, text: e.delta });
        saveTexts(row.id, t, false);
      }
      return;
    }
    saveTexts(row.id, t, true);
    switch (e.type) {
      case "tool": {
        const before = t.tools.get(id);
        const item: Item = {
          ...(before ?? { id, at: Date.now() }),
          kind: "tool",
          name: e.name,
          state: e.state,
          ...(e.input !== undefined && { input: e.input }),
          ...(e.output !== undefined && { output: e.output }),
        };
        t.tools.set(id, item);
        put(row.id, item);
        return;
      }
      case "question":
        t.questions.set(id, e.id);
        put(row.id, {
          id,
          at: Date.now(),
          kind: "question",
          title: e.title,
          tool: e.tool,
          input: e.input,
        });
        ctx.changed();
        return;
      case "session":
        if (e.id !== ws.thread(row.id)?.session) ws.changeThread(row.id, { session: e.id });
        return;
      case "usage": {
        const { type: _, model, ...totals } = e;
        const usage = { ...ws.thread(row.id)?.usage, [model]: totals };
        ws.changeThread(row.id, { usage });
        return;
      }
      case "done":
        return {
          id: `${t.n}/end`,
          at: Date.now(),
          kind: "end",
          reason: e.reason,
          ...(e.error && { error: agentError(e.error) }),
        };
    }
  }

  async function play(row: WorkspaceThread, l: Live, t: Turn, turn: Send): Promise<void> {
    let end: Item | undefined;
    try {
      l.session ??= agent(row).start({
        dir: row.dir,
        resume: row.session,
        model: row.model,
        effort: row.effort as Effort | undefined,
        servers: ctx.servers,
        instructions: INSTRUCTIONS,
      });
      for await (const e of l.session.send(turn)) end = event(row, t, e) ?? end;
    } catch (error) {
      l.session = undefined; // the next turn starts it again, resuming the same conversation
      const id = `${t.n}/end`;
      end = { id, at: Date.now(), kind: "end", reason: "failed", error: agentError(error) };
    }
    try {
      finish(row, t, end);
    } finally {
      // Whatever went wrong saving the end, the thread must not look busy for good.
      l.turn = undefined;
      ctx.changed();
    }
  }

  function finish(row: WorkspaceThread, t: Turn, end: Item | undefined): void {
    saveTexts(row.id, t, true);
    refuseWaiting(row.id, t.questions.keys());
    // A turn that was stopped or failed can leave a tool mid-run; it isn't running any more.
    for (const tool of t.tools.values()) {
      if (tool.kind === "tool" && tool.state === "running")
        put(row.id, { ...tool, state: "failed" });
    }
    try {
      // So an edit the agent made with its own file tools is a version too.
      saveVersion(row.dir);
    } catch (error) {
      // The turn still has to end, or the thread would look busy for good.
      console.error(`mockingbird: this turn's version wasn't saved: ${(error as Error).message}`);
    }
    put(row.id, end ?? { id: `${t.n}/end`, at: Date.now(), kind: "end", reason: "finished" });
    ws.touchThread(row.id);
  }

  return {
    running: (thread: string) => live.get(thread)?.turn !== undefined,
    waiting: (thread: string) => (live.get(thread)?.turn?.questions.size ?? 0) > 0,

    /** The conversation so far, with the text still being written as it is now. */
    items(thread: string): Item[] {
      const t = live.get(thread)?.turn;
      const saved = ws.items(thread) as Item[];
      return t ? saved.map((i) => t.texts.get(i.id)?.item ?? i) : saved;
    },

    /** Starts a turn and returns once the user's message is in; the agent goes on without the request. */
    send(row: WorkspaceThread, turn: Send): void {
      if (closing) throw new Refuse(409, "mockingbird is closing. Open it again to carry on.");
      const l = of(row.id);
      if (l.turn) {
        throw new Refuse(
          409,
          "The agent is still working in this thread. Wait for it, or stop it.",
        );
      }
      agent(row);
      const n = (ws.items(row.id) as Item[]).filter((i) => i.kind === "user").length + 1;
      let finished = () => {};
      const over = new Promise<void>((r) => {
        finished = r;
      });
      const t: Turn = { n, texts: new Map(), tools: new Map(), questions: new Map(), over };
      l.turn = t;
      put(row.id, {
        id: `${n}/user`,
        at: Date.now(),
        kind: "user",
        text: turn.text,
        ...(turn.files?.length && { files: turn.files }),
      });
      if (n === 1 && row.title === "New thread") {
        ws.changeThread(row.id, { title: titleOf(turn.text) || row.title });
      }
      ws.touchThread(row.id);
      ctx.changed();
      play(row, l, t, turn)
        .catch((error) => console.error(`mockingbird: a turn's end wasn't saved: ${error}`))
        .finally(finished);
    },

    stop(thread: string): void {
      const l = live.get(thread);
      if (l?.turn) l.session?.stop();
    },

    answer(row: WorkspaceThread, question: string, answer: Answer): void {
      const l = live.get(row.id);
      const agentId = l?.turn?.questions.get(question);
      const item = (ws.items(row.id) as Item[]).find((i) => i.id === question);
      if (!l?.turn || agentId === undefined || item?.kind !== "question") {
        throw new Refuse(409, "That question isn't waiting for an answer any more.");
      }
      l.turn.questions.delete(question);
      put(row.id, { ...item, answer });
      ctx.changed();
      l.session?.answer(agentId, answer);
    },

    /** The agent's session is let go, so the next turn starts it with the thread's new settings. */
    forget(thread: string): void {
      const l = live.get(thread);
      if (l && !l.turn) l.session = undefined;
    },

    /**
     * Ends what a crash left open: a turn without its end is stopped, and a
     * question nobody answered is answered no, as the agent took it.
     */
    recover(): void {
      for (const row of ws.threads()) {
        const items = ws.items(row.id) as Item[];
        refuseWaiting(
          row.id,
          items.map((i) => i.id),
        );
        const lastUser = items.findLastIndex((i) => i.kind === "user");
        const lastEnd = items.findLastIndex((i) => i.kind === "end");
        if (lastUser > lastEnd) {
          for (const i of items.slice(lastUser)) {
            if (i.kind === "tool" && i.state === "running") {
              ws.putItem(row.id, { ...i, state: "failed" });
            }
          }
          const n = items.filter((i) => i.kind === "user").length;
          ws.putItem(row.id, { id: `${n}/end`, at: Date.now(), kind: "end", reason: "stopped" });
        }
      }
    },

    /** Stops every turn and waits for them to end, for at most `ms`. */
    async close(ms = 5000): Promise<void> {
      closing = true;
      const turns = [...live.values()].flatMap((l) => (l.turn ? [l.turn.over] : []));
      for (const l of live.values()) if (l.turn) l.session?.stop();
      await Promise.race([Promise.all(turns), Bun.sleep(ms)]);
    },
  };
}

export type Runs = ReturnType<typeof runs>;
