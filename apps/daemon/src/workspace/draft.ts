import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ToolServer } from "@mockingbird/agents";
import type { Workspace } from "@mockingbird/store";
import { load } from "@mockingbird/timeline";
import { type Rendering, type ServerMessage, unmadeSaid } from "@mockingbird/wire";
import { callTool, ENDED } from "./engine.ts";
import { away } from "./footage.ts";
import { goneFrom, lutsGoneFrom } from "./gone.ts";
import { FOLDER_GONE } from "./projects.ts";
import { NO_FFMPEG } from "./refuse.ts";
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
 * with `full` the full video (#427). `progress` hears how far along it is, 0 to 1, and
 * `waiting` whether it still waits: another heavy job on the computer has its turn (#1360).
 */
export type StartDraft = (o: {
  engine: ToolServer;
  dir: string;
  file: string;
  full?: boolean;
  progress(fraction: number): void;
  waiting?(is: boolean): void;
}) => Draft;

const DIED = "The preview stopped before it was finished. Try it again.";
/** What a killed render leaves beside the project file: the name it claimed, and its captions'. */
const LEFT = (full?: boolean) => (full ? /-render-\d+\.(mp4|srt)$/i : /-draft-\d+\.(mp4|srt)$/i);

/** The engine's `render` tool, with `draft: true` unless it's `full`, over MCP on a process of its own. */
export const engineDraft: StartDraft = ({ engine, dir, file, full, progress, waiting }) => {
  const folder = dirname(file);
  const before = new Set(readdirSync(folder));
  // A temp folder of its own, so what a killed render was working on goes with it.
  const temp = mkdtempSync(join(tmpdir(), "mockingbird-draft-"));
  const call = callTool({
    engine,
    dir,
    name: "render",
    args: { project: file, ...(!full && { draft: true }) },
    env: { TMPDIR: temp, TEMP: temp, TMP: temp, MOCKINGBIRD_TURN_SAY: "1" },
    progress: { token: "draft", on: progress, waiting },
  });

  let ended: Promise<void> | undefined;
  /** Kills the engine and what it started, then clears what it left. A draft that finished keeps its file. */
  const end = (finished: boolean) => {
    ended ??= (async () => {
      await call.stop();
      // Windows holds on to what a killed program had open for a moment more (#1039).
      if (!finished && process.platform === "win32") await Bun.sleep(100);
      rmSync(temp, { recursive: true, force: true });
      if (finished) return;
      // Only this draft can have made them: a thread's draft is ended before an agent's turn starts there.
      for (const f of readdirSync(folder)) {
        if (LEFT(full).test(f) && !before.has(f)) rmSync(join(folder, f), { force: true });
      }
    })().catch(() => {});
    return ended;
  };

  return {
    done: call.done.then(
      () => end(true),
      async (error) => {
        await end(false);
        throw error;
      },
    ),
    stop: () => end(false),
  };
};

/** The files the project in `file` uses, and the LUTs, that are gone; none when it can't be read, which is said elsewhere. */
function goneIn(file: string): { files: string[]; luts: string[] } {
  try {
    const { project } = load(file);
    return { files: goneFrom(project, file), luts: lutsGoneFrom(project) };
  } catch {
    return { files: [], luts: [] };
  }
}

/**
 * Why a draft of the project in `file` failed, for the user: the engine's own words are written
 * for an agent. `gone` when it's that a file or a LUT it uses can't be found, or its
 * project's folder (`lost`).
 */
function why(
  error: unknown,
  file: string,
  lost: boolean,
  full?: boolean,
): { error: string; gone?: true } {
  const message = error instanceof Error ? error.message : String(error);
  const said = (s: string) => (full ? s.replace(/the preview/gi, "The full video") : s);
  if (message === ENDED) return { error: said(DIED) };
  if (/has no clips yet/.test(message)) {
    return {
      error: `This video has no clips yet, so there's nothing to ${full ? "render" : "preview"}.`,
    };
  }
  // Bun's words for a program that isn't there.
  if (/^Executable not found in \$PATH: "ff(mpeg|probe)"/.test(message))
    return { error: NO_FFMPEG };
  console.error(`mockingbird: a draft failed: ${message}`);
  // The disk is asked, not the message, which names one file at most, and by its path (#909).
  if (lost) return { error: FOLDER_GONE, gone: true };
  const { files, luts } = goneIn(file);
  if (files.length || luts.length) return { error: unmadeSaid(files, full, luts), gone: true };
  return {
    error: said(
      "The preview couldn't be made. Ask the agent to render the video, and it can say what went wrong.",
    ),
  };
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
    /** Where the videos already copied to a project are noted. */
    ws?: Workspace;
    /** Whether an agent's turn runs in the thread now. */
    running(thread: string): boolean;
  },
  startDraft: StartDraft = engineDraft,
) {
  /** One draft a thread at most. */
  const running = new Map<string, Running>();
  /** A thread's draft waiting for its full video to be made (#567): the newest change's. */
  const queued = new Map<string, { dir: string; video: { name: string; file: string } }>();
  /** When each thread's last draft to be ended is gone, with what it left. */
  const ending = new Map<string, Promise<void>>();
  let closing = false;

  /** Whether the folder of the thread's project is gone. */
  const folderGone = (thread: string) => {
    const t = ctx.ws?.thread(thread);
    return !!ctx.ws && !!t && away(ctx.ws, t);
  };

  /** The render on its way in a thread, as the page is told it. */
  const said = (r: Running): Rendering => ({
    video: r.video,
    ...(r.fraction !== undefined && { fraction: r.fraction }),
    ...(r.full && { full: true as const }),
    ...(r.queued && { queued: true as const }),
    ...(r.waiting && { waiting: true as const }),
  });

  /** Ends the thread's draft, if it has one. Its engine can take seconds to go: `ending` says when. */
  const end = (thread: string) => {
    const r = running.get(thread);
    if (!r) return;
    running.delete(thread);
    ending.set(
      thread,
      Promise.resolve(r.stop()).catch(() => {}),
    );
  };

  /** Starts the draft waiting in `thread`, if there is one. */
  const next = (thread: string) => {
    const q = queued.get(thread);
    queued.delete(thread);
    if (q) begin(thread, q.dir, q.video);
  };

  /**
   * Starts a draft of `video` in the thread at `dir`, in place of one already on its way there.
   * `full`: the full video instead (#427), copied once done to the folder the project `full.project`
   * is in then, not when it started. A draft asked for while the full video is made waits for it,
   * and the page is told it will (#567): a change made by hand doesn't stop the full video.
   */
  function start(
    thread: string,
    dir: string,
    video: { name: string; file: string },
    full?: { project: string },
  ): void {
    if (closing) return; // the server is stopping, and nothing would be left to end this one
    const before = running.get(thread);
    if (before?.full && !full) {
      queued.set(thread, { dir, video });
      before.queued = true;
      ctx.publish(thread, { type: "render", thread, ...said(before) });
      return;
    }
    begin(thread, dir, video, full);
  }

  /** As `start`, in place of any draft the thread has, the full video too. */
  function begin(
    thread: string,
    dir: string,
    video: { name: string; file: string },
    full?: { project: string },
  ): void {
    const whole = full && { full: true as const };
    const say = (m: { fraction?: number; done?: true; error?: string; gone?: true }) =>
      ctx.publish(thread, {
        ...{ type: "render", thread, video: video.name, ...whole },
        ...(mine.queued && !m.done && { queued: true }),
        ...m,
      });
    const waited = running.get(thread)?.waiting;
    end(thread);
    // The one before is gone, with what it left, before this one's engine starts.
    const gone = ending.get(thread) ?? Promise.resolve();
    const mine: Running = { video: video.name, ...whole, stop: () => gone };
    // In place of one that waited its turn, it's taken to wait too until its engine says if it does.
    // Else each change by hand says a preview is being made, and a second later that it waits (#1360).
    if (waited) mine.waiting = true;
    const current = () => running.get(thread) === mine;
    running.set(thread, mine);
    ctx.publish(thread, { type: "render", thread, ...said(mine) });
    let sent = 0;
    const progress = (f: number) => {
      const fraction = Math.min(1, Math.max(0, f));
      if (!current() || !(fraction > (mine.fraction ?? -1))) return;
      mine.fraction = fraction;
      if (Date.now() - sent < EVERY) return;
      sent = Date.now();
      say({ fraction });
    };
    const waiting = (is: boolean) => {
      // Told once: the engine says it again every half a minute.
      if (!current() || is === !!mine.waiting) return;
      if (is) mine.waiting = true;
      else delete mine.waiting;
      ctx.publish(thread, { type: "render", thread, ...said(mine) });
    };
    void gone
      .then(() => {
        if (!current()) return; // another took its place, or the server is closing
        const engine = ctx.servers.mockingbird;
        if (!engine) throw new Error("no engine to render with");
        const how = { full: !!full, progress, waiting };
        const draft = startDraft({ engine, dir, file: video.file, ...how });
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
        if (!failed && full) publish(dir, full.project, ctx.projectDir, ctx.tell, ctx.ws);
        say({
          done: true,
          ...(failed && why(failed.error, video.file, folderGone(thread), !!full)),
        });
        next(thread);
      });
  }

  return {
    rendering(thread: string): Rendering | undefined {
      const r = running.get(thread);
      return r && said(r);
    },

    start,

    /**
     * A draft of `video` after a change to it. One with no clips left has
     * nothing to preview, which the page says: a draft would only fail and
     * say it again, as an error (#569). So the preview on its way stops, and
     * none takes its place. A full video being made keeps going (#567): only
     * the preview waiting for it is dropped. The change is saved by now: a
     * project that can't be read back just gets no draft.
     */
    after(thread: string, dir: string, video: { name: string; file: string }): void {
      let clips: number;
      try {
        clips = load(video.file).project.clips.length;
      } catch {
        return;
      }
      const r = running.get(thread);
      if (clips) start(thread, dir, video);
      else if (!r?.full) void this.stop(thread);
      else if (queued.delete(thread)) {
        delete r.queued;
        ctx.publish(thread, { type: "render", thread, ...said(r) });
      }
    },

    /**
     * Ends the thread's draft and waits for what it left to be cleared, a
     * half-made video included. An agent's turn is about to start there, and
     * its renders are told from a killed draft's leftovers only by which came
     * first. `then`: the user stopped it, and a draft waiting for it takes its
     * place at once, so the page never says between them that nothing is on its way.
     */
    async stop(thread: string, then = false): Promise<void> {
      if (!then) queued.delete(thread);
      const r = running.get(thread);
      if (queued.has(thread)) next(thread);
      else if (r) {
        end(thread);
        ctx.publish(thread, { type: "render", thread, video: r.video, done: true });
      }
      await ending.get(thread);
    },

    /**
     * Ends every draft, and waits for them to be gone, for at most `ms`: an engine that doesn't
     * listen is killed after three seconds (`callTool`). None starts after.
     */
    async close(ms = 4000): Promise<void> {
      closing = true;
      queued.clear();
      for (const thread of [...running.keys()]) end(thread);
      // One stopped a moment ago is waited for too: only the server clears what it left.
      await Promise.race([Promise.all(ending.values()), Bun.sleep(ms)]);
    },
  };
}

export type Drafts = ReturnType<typeof drafts>;
