import type { Answer, Effort } from "@mockingbird/agents/types";

/**
 * What the workspace's server and its page say to each other (#376). Types
 * and one pure function, plus the grade contract's values re-exported, with nothing from Bun or the browser in it, so the
 * server, the page and their tests all read the same file.
 *
 * HTTP, all JSON. A change is a POST (a PATCH for prefs) with `content-type: application/json`,
 * answered with its reply or, on a 4xx, `{ error: "a sentence for the user" }`.
 * Every request carries the token (WORKSPACE.md §2).
 *
 *   GET  /api/state                     → State
 *   GET  /api/prefs                     → Prefs, {} until one is saved
 *   PATCH /api/prefs                    Prefs: names to set, null to take off; 16 KB → Prefs
 *   POST /api/needs/install             {}              → {}, once Apple's installer is open
 *   POST /api/projects                  NewProject      → { project: id, already?: true }
 *   POST /api/projects/:id              ProjectChange   → {}
 *   DELETE /api/projects/:id            takes a `removable` project off the list, with its threads → {}
 *   POST /api/projects/:id/threads      NewThread       → { thread: id }
 *   POST /api/threads/:id               ThreadChange    → {}
 *   POST /api/threads/:id/send          Send            → {}
 *   POST /api/threads/:id/stop          {}              → {}
 *   POST /api/threads/:id/delete        DeleteThread    → {}
 *   POST /api/threads/:id/answer        AnswerQuestion  → {}
 *   GET  /api/threads/:id/video         Video's side of a thread → ThreadVideo; /captions: captions.ts
 *   GET  /api/threads/:id/still?file=&t=&w=   one frame of a source file → image/jpeg
 *   GET  /api/threads/:id/wave?file=         a file's sound, how loud it is all along → Wave
 *   GET  /api/threads/:id/source?file=       a clip's whole video file, with Range (COLOUR.md)
 *   GET  /api/threads/:id/tags?file=         its range and YUV matrix tags, and where its frames are → SourceTags (COLOUR.md §11)
 *   GET  /api/lut?grade=                     the .cube a grade bakes to → text; &moving=1, here and on
 *                                            a graded still: a control is moving, the small LUT will do
 *   GET  /api/threads/:id/output?name=  a render, with Range; &v: when it was made; &download: to save → the video file
 *   POST /api/threads/:id/back          GoBack          → {}
 *   POST /api/threads/:id/keep          Keep            → {}
 *   GET  /api/threads/:id/stays?for=keep or delete   files the project wouldn't get → Stays
 *   GET  /api/threads/:id/size          the most deleting it would give back → { bytes }
 *   POST /api/threads/:id/edit          HandEdit        → {}
 *   POST /api/threads/:id/render        RenderDraft     → {}
 *   POST /api/threads/:id/stop-render   {}              → {}: stops the full video being made
 *   GET  /api/projects/:id/library      → Library
 *   POST /api/projects/:id/library      ImportFiles     → { files: Imported[] }
 *   POST /api/projects/:id/library/remove or /rename   LibraryFile → {}
 *   GET  /api/projects/:id/library/file?path=    a library file, with Range
 *   GET  /api/projects/:id/library/video?name=   a finished video, with Range
 *   GET  /api/projects/:id/library/thumb?path= or ?video=   its picture → image/jpeg
 *   GET  /api/agents                    → AgentsReport
 *   GET  /api/colour-notes              → ColourNotes
 *   POST /api/colour-notes/yes or /forget   ColourNote → ColourNotes: the note as the page showed it
 *   POST /api/uploads?name=<file name>  the file's bytes → { path }
 *   POST /api/uploads/discard      { path } → { removed }: an attachment taken off a message
 *   GET  /api/ws                        a WebSocket: ClientMessage up, ServerMessage down
 *   GET  anything else                  the page
 */

export * from "@mockingbird/grade";
export type * from "./agents.ts";
export type * from "./captions.ts";
export type * from "./colour-notes.ts";
export type * from "./library.ts";
export { kindOf } from "./library.ts";
export { folderName, goneSaid, lutsGoneSaid, unmadeSaid } from "./names.ts";
export * from "./video.ts";
export type { Answer, Effort };

/** An agent the user can pick. `ready` is false when its program isn't installed, with `why`. */
export type AgentInfo = {
  id: string;
  name: string;
  /** Model names to offer besides the agent's own default. */
  models: string[];
  efforts: Effort[];
  ready: boolean;
  why?: string;
};

export type Video = { name: string; file: string };

export type Thread = {
  id: string;
  project: string;
  title: string;
  agent: string;
  model?: string;
  effort?: Effort;
  /** A turn is running. */
  running: boolean;
  /** A question is waiting for the user. */
  waiting: boolean;
  /** Settled: out of the list, kept on disk. */
  archived: boolean;
  updatedAt: number;
  /** When it was last opened in a window: a new window opens the latest (#410). */
  openedAt?: number;
  /** The project's side chat (#536): out of the thread list, never what a new window opens. */
  side?: true;
};

export type Project = {
  id: string;
  name: string;
  dir: string;
  videos: Video[];
  archived: boolean;
  /** Its folder can't be found (#415): moved, renamed or deleted. Opening it where it is brings it back. */
  missing?: true;
  /** Beside `missing`: its folder was deleted or moved, and isn't on a drive that's out, so it can be taken off the list (#1362). */
  removable?: true;
  /** Newest first. */
  threads: Thread[];
};

/** What projects and versions need that this computer hasn't got (#1361). Gone as soon as it has. */
export type Needs = {
  reason: "none" | "tools" | "licence" | "old" | "broken";
  /** What to tell the user, a command in it in backticks. */
  said: string;
  /** The page is on the Mac that needs it, so it can open Apple's installer. */
  install?: true;
};

export type State = { projects: Project[]; agents: AgentInfo[]; needs?: Needs };

/** One thing in a thread's conversation. `id` is unique in the thread; `at` is ms since the epoch. */
export type Item =
  | { id: string; at: number; kind: "user"; text: string; files?: string[] }
  | { id: string; at: number; kind: "text"; text: string }
  | {
      id: string;
      at: number;
      kind: "tool";
      name: string;
      state: "running" | "done" | "failed";
      input?: unknown;
      output?: string;
    }
  | {
      id: string;
      at: number;
      kind: "question";
      title: string;
      tool: string;
      input: Record<string, unknown>;
      /** Missing while it waits. */
      answer?: Answer;
      /** Stop, or a crash, ended it: the `answer` is what the agent got, not the user's (#1056). */
      unanswered?: true;
    }
  /** How a turn ended. A turn that finished has one too, so the page knows it's over. */
  | {
      id: string;
      at: number;
      kind: "end";
      reason: "finished" | "stopped" | "failed";
      error?: string;
    };

/** `project`: from Find its folder, the id of the project `folder` has to be. */
export type NewProject = { name: string } | { folder: string; project?: string };
export type ProjectChange = { name?: string; archived?: boolean };
/** `side: true` answers the project's side chat, made the first time it's asked for. */
export type NewThread = {
  title?: string;
  agent?: string;
  model?: string;
  effort?: Effort;
  side?: boolean;
};
/** The page's saved settings (theme, font, layout): the engine keeps them and doesn't read them. */
export type Prefs = Record<string, unknown>;
/** A `null` model or effort puts it back to the agent's own default. */
export type ThreadChange = {
  title?: string;
  agent?: string;
  model?: string | null;
  effort?: Effort | null;
  archived?: boolean;
};
/** `safe`: only if it's still settled and `Stays.safe` still holds, asked again just before it goes (#1362). */
export type DeleteThread = { safe?: true };
export type Send = { text: string; files?: string[] };
export type AnswerQuestion = { question: string; answer: Answer };

/** What the desktop app adds to the page, as `window.mockingbirdDesktop`. A plain browser has none of it. */
export type Desktop = {
  /** A folder the user picked in the system's dialog, or undefined if they closed it. */
  pickFolder(): Promise<string | undefined>;
  /** Files the user picked in the system's dialog; none if they closed it. */
  pickFiles(): Promise<string[]>;
  /** Where a file dropped on the window is on this computer. */
  pathOf(file: File): string | undefined;
  /** Opens the `renders/` folder of the project whose folder is `dir` in the system's file manager (#427). */
  showInFolder(dir: string): Promise<boolean>;
};

/**
 * The page says it's showing real state by setting
 * `document.documentElement.dataset.ready = "true"` once the first `state`
 * message has been drawn. The desktop app's smoke test and the browser
 * tests wait for it.
 */
export const READY = "ready";

/** Page to server, over the WebSocket. A watch gets a `thread` snapshot, then changes; `again`: a reconnect. */
export type ClientMessage = { type: "watch" | "unwatch"; thread: string; again?: true };

/** Server to page, over the WebSocket. */
export type ServerMessage =
  /** On connecting, and whenever a project or a thread's row changes. */
  | { type: "state"; state: State }
  /** A watched thread's whole conversation so far. */
  | { type: "thread"; thread: string; items: Item[] }
  /** A new item, or one that changed, by its id. */
  | { type: "item"; thread: string; item: Item }
  /** More text on the end of a `text` item. */
  | { type: "delta"; thread: string; id: string; text: string }
  /**
   * A draft, or the `full` video, rendered for the page (#384). The first message has no
   * `fraction`, the ones after say how far along it is from 0 to 1, and the last has `done`,
   * with `error` (a sentence for the user) when it failed. A change by hand starts a draft,
   * restarting one on its way. `gone` when the error is that a file the video uses can't be found
   * (#909), which is over once they're back. On a message without `fraction` the page asks for the video again.
   */
  | {
      type: "render";
      thread: string;
      video: string;
      full?: true;
      fraction?: number;
      queued?: true;
      waiting?: true;
      done?: true;
      error?: string;
      gone?: true;
    }
  /** A project's library has a file it didn't have (#392): a page showing it asks for it again. */
  | { type: "library"; project: string };

/** A thread's conversation after one more message about it. Messages about other threads change nothing. */
export function apply(items: Item[], thread: string, m: ServerMessage): Item[] {
  if (m.type === "state" || m.type === "render" || m.type === "library") return items;
  if (m.thread !== thread) return items;
  if (m.type === "thread") return m.items;
  if (m.type === "item") {
    const at = items.findIndex((i) => i.id === m.item.id);
    return at < 0 ? [...items, m.item] : items.with(at, m.item);
  }
  return items.map((i) =>
    i.id === m.id && i.kind === "text" ? { ...i, text: i.text + m.text } : i,
  );
}
