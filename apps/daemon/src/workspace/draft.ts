import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import type { Rendering, ServerMessage } from "@mockingbird/wire";
import { older, publish, remove, renders } from "./renders.ts";

/**
 * Drafts made for the page (#384): after a change by hand, or when the user
 * asks for one. The thread's own engine renders it, started the way an agent
 * starts it, and its progress goes to every page watching the thread.
 */

/** A draft on its way. `done` rejects when it failed; `stop` ends it and everything it started. */
export type Draft = { done: Promise<void>; stop(): void | Promise<void> };

/**
 * Starts a draft of the project in `file`, in the thread's folder `dir`, or
 * with `full` the full video (#427). `progress` hears how far along it is, 0 to 1.
 */
export type StartDraft = (o: {
  engine: ToolServer;
  dir: string;
  file: string;
  full?: boolean;
  progress(fraction: number): void;
}) => Draft;

const DIED = "The preview stopped before it was finished. Try it again.";
const TOKEN = "draft";
/** What a killed render leaves beside the project file: the name it claimed, and its captions'. */
const LEFT = (full?: boolean) => (full ? /-render-\d+\.(mp4|srt)$/i : /-draft-\d+\.(mp4|srt)$/i);

type Reply = {
  id?: number;
  method?: string;
  params?: { progressToken?: unknown; progress?: unknown; total?: unknown };
  result?: { content?: { text?: string }[]; isError?: boolean };
  error?: { message?: string };
};

/** The engine's `render` tool, with `draft: true` unless it's `full`, over MCP on a process of its own. */
export const engineDraft: StartDraft = ({ engine, dir, file, full, progress }) => {
  const folder = dirname(file);
  const before = new Set(readdirSync(folder));
  // A temp folder of its own, so what a killed render was working on goes with it.
  const temp = mkdtempSync(join(tmpdir(), "mockingbird-draft-"));
  const posix = process.platform !== "win32";
  const child = spawn(engine.command, engine.args ?? [], {
    cwd: dir,
    env: { ...process.env, ...engine.env, TMPDIR: temp, TEMP: temp, TMP: temp },
    stdio: ["pipe", "pipe", "ignore"],
    // A process group of its own, so its ffmpeg can be killed with it.
    detached: posix,
  });
  const exited = new Promise<void>((r) => {
    child.once("exit", () => r());
    child.once("error", () => r()); // it never started
  });

  const kill = () => {
    if (child.pid === undefined) return;
    try {
      if (posix) process.kill(-child.pid, "SIGKILL");
      else {
        // ponytail: not run on Windows yet. If taskkill can't start, the engine alone is killed.
        const tree = ["/pid", String(child.pid), "/T", "/F"];
        spawn("taskkill", tree, { stdio: "ignore" }).on("error", () => child.kill());
      }
    } catch {
      // Nothing of it is left to kill.
    }
  };

  let ended: Promise<void> | undefined;
  /** Kills the engine and what it started, then clears what it left. A draft that finished keeps its file. */
  const end = (finished: boolean) => {
    ended ??= (async () => {
      kill();
      await exited;
      rmSync(temp, { recursive: true, force: true });
      if (finished) return;
      // Only this draft can have made them: a thread's draft is ended before an agent's turn starts there.
      for (const f of readdirSync(folder)) {
        if (LEFT(full).test(f) && !before.has(f)) rmSync(join(folder, f), { force: true });
      }
    })().catch(() => {});
    return ended;
  };

  const done = new Promise<void>((resolve, reject) => {
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    const read = (m: Reply) => {
      if (m.method === "notifications/progress" && m.params?.progressToken === TOKEN) {
        const { progress: at, total } = m.params;
        if (typeof at === "number" && typeof total === "number" && total > 0) progress(at / total);
      } else if (m.id === 1 && m.result) {
        send({ method: "notifications/initialized" });
        send({
          id: 2,
          method: "tools/call",
          params: {
            name: "render",
            // The engine's own look gate holds for both: a full render is refused as a draft is.
            arguments: { project: file, ...(!full && { draft: true }) },
            _meta: { progressToken: TOKEN },
          },
        });
      } else if (m.id === 2 && m.result && !m.result.isError) resolve();
      else if (m.id === 1 || m.id === 2) {
        const text = m.result?.content?.map((c) => c.text ?? "").join("\n");
        reject(new Error(text || m.error?.message || DIED));
      }
    };
    let buffer = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        let m: Reply | null;
        try {
          m = JSON.parse(line);
        } catch {
          continue; // not the protocol's
        }
        if (typeof m === "object" && m !== null) read(m);
      }
    });
    child.once("error", () => reject(new Error(DIED)));
    child.once("close", () => reject(new Error(DIED)));
    child.stdin.on("error", () => {}); // it died mid-write; `close` says so
    // No elicitation capability: this client can't show the engine's questions, so it's never asked one.
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "mockingbird-workspace", version: "1" },
      },
    });
  });

  return {
    done: done.then(
      () => end(true),
      async (error) => {
        await end(false);
        throw error;
      },
    ),
    stop: () => end(false),
  };
};

/** Why a draft failed, for the user: the engine's own words are written for an agent. */
function why(error: unknown, full?: boolean): string {
  const message = error instanceof Error ? error.message : String(error);
  const said = (s: string) => (full ? s.replace(/the preview/gi, "The full video") : s);
  if (message === DIED) return said(DIED);
  if (/hasn't approved a look/.test(message)) {
    return `This video has titles or graphics, and their look needs your yes first. Ask the agent to show you the look in the conversation, say yes there, then make the ${full ? "video" : "preview"} again.`;
  }
  if (/has no clips yet/.test(message)) {
    return `This video has no clips yet, so there's nothing to ${full ? "render" : "preview"}.`;
  }
  console.error(`mockingbird: a draft failed: ${message}`);
  return said(
    "The preview couldn't be made. Ask the agent to render the video, and it can say what went wrong.",
  );
}

/** The least time between two messages saying how far along a draft is, in ms. */
const EVERY = 250;

type Running = Rendering & { stop(): void | Promise<void> };

export function drafts(
  ctx: {
    servers: Record<string, ToolServer>;
    publish(thread: string, m: ServerMessage): void;
    /** Tells every page a project's library has a new file. */
    tell(m: ServerMessage): void;
    /** Where a project's folder is now: it can be moved while a video is made. */
    projectDir(project: string): string | undefined;
    /** Whether an agent's turn runs in the thread now. */
    running(thread: string): boolean;
  },
  startDraft: StartDraft = engineDraft,
) {
  /** One draft a thread at most. */
  const running = new Map<string, Running>();
  let closing = false;

  return {
    rendering(thread: string): Rendering | undefined {
      const r = running.get(thread);
      return (
        r && {
          video: r.video,
          ...(r.fraction !== undefined && { fraction: r.fraction }),
          ...(r.full && { full: true as const }),
        }
      );
    },

    /**
     * Starts a draft of `video` in the thread at `dir`, in place of one already on its way there.
     * `full`: the full video instead (#427), copied once done to the folder the project `full.project`
     * is in then, not when it started.
     */
    start(
      thread: string,
      dir: string,
      video: { name: string; file: string },
      full?: { project: string },
    ): void {
      if (closing) return; // the server is stopping, and nothing would be left to end this one
      const whole = full && { full: true as const };
      const say = (m: { fraction?: number; done?: true; error?: string }) =>
        ctx.publish(thread, { type: "render", thread, video: video.name, ...whole, ...m });
      // The one before is gone, with what it left, before this one's engine starts.
      const gone = Promise.resolve(running.get(thread)?.stop()).catch(() => {});
      const mine: Running = { video: video.name, ...whole, stop: () => gone };
      const current = () => running.get(thread) === mine;
      running.set(thread, mine);
      say({});
      let sent = 0;
      const progress = (f: number) => {
        const fraction = Math.min(1, Math.max(0, f));
        if (!current() || !(fraction > (mine.fraction ?? -1))) return;
        mine.fraction = fraction;
        if (Date.now() - sent < EVERY) return;
        sent = Date.now();
        say({ fraction });
      };
      gone
        .then(() => {
          if (!current()) return; // another took its place, or the server is closing
          const engine = ctx.servers.mockingbird;
          if (!engine) throw new Error("no engine to render with");
          const draft = startDraft({ engine, dir, file: video.file, full: !!full, progress });
          mine.stop = draft.stop;
          return draft.done;
        })
        .then(
          () => undefined,
          (error: unknown) => ({ error }),
        )
        .then((failed) => {
          if (!current()) return; // stopped: it says nothing more
          running.delete(thread);
          // The newest preview of each video is all that's kept (#426). Not while the agent
          // works there: its own preview may be on its way. Opening the thread clears them later.
          if (!failed && !ctx.running(thread)) remove(dir, older(renders(dir)));
          if (!failed && full) publish(dir, full.project, ctx.projectDir, ctx.tell);
          say({ done: true, ...(failed && { error: why(failed.error, !!full) }) });
        });
    },

    /**
     * Ends the thread's draft and waits for what it left to be cleared. An
     * agent's turn is about to start there, and its renders are told from a
     * killed draft's leftovers only by which came first.
     */
    async stop(thread: string): Promise<void> {
      const r = running.get(thread);
      if (!r) return;
      running.delete(thread);
      ctx.publish(thread, { type: "render", thread, video: r.video, done: true });
      await Promise.resolve(r.stop()).catch(() => {});
    },

    /** Ends every draft, and waits for them to be gone, for at most `ms`. None starts after. */
    async close(ms = 2000): Promise<void> {
      closing = true;
      const all = [...running.values()];
      running.clear();
      await Promise.race([Promise.allSettled(all.map(async (r) => r.stop())), Bun.sleep(ms)]);
    },
  };
}

export type Drafts = ReturnType<typeof drafts>;
