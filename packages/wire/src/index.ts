import type { Answer, Effort } from "@mockingbird/agents/types";
import type { FixWord } from "./captions.ts";

/**
 * What the workspace's server and its page say to each other (#376). Types
 * and one pure function, with nothing from Bun or the browser in it, so the
 * server, the page and their tests all read the same file.
 *
 * HTTP, all JSON. A change is a POST with `content-type: application/json`,
 * answered with its reply or, on a 4xx, `{ error: "a sentence for the user" }`.
 * Every request carries the token (WORKSPACE.md §2).
 *
 *   GET  /api/state                     → State
 *   POST /api/projects                  NewProject      → { project: id, already?: true }
 *   POST /api/projects/:id              ProjectChange   → {}
 *   POST /api/projects/:id/threads      NewThread       → { thread: id }
 *   POST /api/threads/:id               ThreadChange    → {}
 *   POST /api/threads/:id/send          Send            → {}
 *   POST /api/threads/:id/stop or /delete   {}          → {}
 *   POST /api/threads/:id/answer        AnswerQuestion  → {}
 *   GET  /api/threads/:id/video         Video's side of a thread → ThreadVideo; /captions: captions.ts
 *   GET  /api/threads/:id/still?file=&t=&w=   one frame of a source file → image/jpeg
 *   GET  /api/threads/:id/output?name=  a render, with Range; &download: to save → the video file
 *   POST /api/threads/:id/back          GoBack          → {}
 *   POST /api/threads/:id/keep          {}              → {}
 *   POST /api/threads/:id/edit          HandEdit        → {}
 *   POST /api/threads/:id/render        RenderDraft     → {}
 *   GET  /api/projects/:id/library      → Library
 *   POST /api/projects/:id/library      ImportFiles     → { files: Imported[] }
 *   POST /api/projects/:id/library/remove or /rename   LibraryFile → {}
 *   GET  /api/projects/:id/library/file?path=    a library file, with Range
 *   GET  /api/projects/:id/library/video?name=   a finished video, with Range
 *   GET  /api/projects/:id/library/thumb?path= or ?video=   its picture → image/jpeg
 *   GET  /api/agents                    → AgentsReport
 *   POST /api/uploads?name=<file name>  the file's bytes → { path }
 *   GET  /api/ws                        a WebSocket: ClientMessage up, ServerMessage down
 *   GET  anything else                  the page
 */

export type * from "./agents.ts";
export type * from "./captions.ts";
export type * from "./library.ts";
export { kindOf } from "./library.ts";
export { folderName } from "./names.ts";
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
};

export type Project = {
  id: string;
  name: string;
  dir: string;
  videos: Video[];
  archived: boolean;
  /** Its folder can't be found (#415): moved, renamed or deleted. Opening it where it is brings it back. */
  missing?: true;
  /** Newest first. */
  threads: Thread[];
};

export type State = { projects: Project[]; agents: AgentInfo[] };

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
    }
  /** How a turn ended. A turn that finished has one too, so the page knows it's over. */
  | {
      id: string;
      at: number;
      kind: "end";
      reason: "finished" | "stopped" | "failed";
      error?: string;
    };

export type NewProject = { name: string } | { folder: string };
export type ProjectChange = { name?: string; archived?: boolean };
export type NewThread = { title?: string; agent?: string; model?: string; effort?: Effort };
/** A `null` model or effort puts it back to the agent's own default. */
export type ThreadChange = {
  title?: string;
  agent?: string;
  model?: string | null;
  effort?: Effort | null;
  archived?: boolean;
};
export type Send = { text: string; files?: string[] };
export type AnswerQuestion = { question: string; answer: Answer };

/**
 * The video beside a thread's conversation (#382): what it rendered, what
 * each version changed, and what's on its timeline. The page asks for it
 * when a thread opens and again whenever one of the thread's turns ends or
 * a tool finishes. Every address in it is a path on this server, ready to
 * be an `<img>` or `<video>` source. Times are seconds in the finished
 * video.
 */
export type ThreadVideo = {
  /** Renders in the thread's folder, newest first. */
  outputs: Output[];
  /** The thread's versions, newest first. The first is what the thread holds now. */
  versions: VersionInfo[];
  /** Each video in the project, as the thread has it now. */
  timelines: Timeline[];
  /** True when the thread has an edit of its own that differs from the project's, so keeping it would change something. */
  canKeep: boolean;
  /** The thread's own edit is the video's current one; or the version keeping replaces, kept from another thread since (#421). */
  current?: true;
  replaces?: { title: string; at: number; changes: Changed[] };
  /** The draft being rendered for the page now (#384), if one is. */
  rendering?: Rendering;
  /** Videos whose project file can't be read (#415). Their timeline isn't in `timelines`. */
  damaged?: string[];
  /** Changes no version has (#428, #415): a save that failed, or a file changed elsewhere. The latest version can be gone back to. */
  unsaved?: true;
};

/** A draft, or the `full` video (#427), on its way: which video, and how far along from 0 to 1. */
export type Rendering = { video: string; fraction?: number; full?: true };

/** A rendered file: `draft` is a half-size preview, `video` the video it's of if known (#387). */
export type Output = {
  name: string;
  url: string;
  at: number;
  bytes: number;
  draft: boolean;
  video?: string;
  /** True when its video's project file changed after it was made (#403): it's of an earlier edit. */
  stale?: boolean;
  /** A look board from `look` (#420), or a full render of a video; a draft is neither. */
  board?: true;
  final?: true;
};

/** One saved version. `id` is for `GoBack` and for keys, never for the user's eyes. */
export type VersionInfo = { id: string; at: number; title: string; changes: Changed[] };

/** One change in a sentence, with the frame that shows it before and after, when there is one. */
export type Changed = { text: string; before?: string; after?: string };

/** A video's timeline, read from its project file. */
export type Timeline = {
  /** The video's name, as `State`'s `Video.name`. */
  name: string;
  /** Seconds. */
  length: number;
  /** The clips, in order, end to end. */
  clips: Bar[];
  texts: Bar[];
  /** Pictures and clips laid over the video (b-roll, overlays, generated graphics). */
  inserts: Bar[];
  /** Music and other sound added under the video. */
  sound: Bar[];
  /** Whether captions are on. */
  captions: boolean;
  /** Where the captions sit in the picture, as a text's `y`, when they're on (#387). */
  captionsY?: number;
};

/** A part of the picture, each side from 0 to 1 of its width or height, from the top left. */
export type Area = { x: number; y: number; w: number; h: number };

/**
 * Something on a timeline: where it starts, how long it lasts, what to call
 * it, and a frame of it when it has one.
 *
 * The rest is what a change by hand (#384) is counted in, as the project
 * file holds it. A clip's `from` and `to` are seconds in its source, played
 * at `speed` (1 when absent). A text's, an overlay's or a sound's `from` and
 * `to` are seconds from `origin`: the start, in the finished video, of the
 * clip it's tied to, or 0 when it's tied to none. A sound has `from` only,
 * which the project file calls `at`. `text` is a text's words in full, where
 * `label` may be cut short.
 *
 * Where it is in the picture (#387): a text has `y`, the height of its
 * middle from 0 at the top to 1 at the bottom, and is always centred across.
 * An overlay with `box` sits in that part of the picture, and one without
 * fills it. `follows` means the box moves with something in the picture, so
 * it can't be moved by hand.
 */
export type Bar = {
  id: string;
  start: number;
  length: number;
  label: string;
  still?: string;
  from?: number;
  to?: number;
  speed?: number;
  origin?: number;
  text?: string;
  y?: number;
  box?: Area;
  follows?: true;
};

/**
 * A change made by hand on the timeline (#384) or in the picture (#387).
 * `ops` are the edit tool's own (MCP.md, "Projects"), but for `captions` and `add`, which the
 * server turns into one. Applied all or none as one version; only these shapes get through,
 * never the look's approval. Refused with a 409 while the agent is working.
 */
export type HandEdit = { video: string; ops: HandOp[] };

export type HandOp =
  /** A clip's new source seconds. */
  | { op: "trim"; id: string; from?: number; to?: number }
  /** Cuts a clip in two at `at` seconds in its source. */
  | { op: "split"; id: string; at: number }
  /** Moves a clip to place `index` in the cut, counted from 0. */
  | { op: "move"; id: string; index: number }
  | { op: "remove"; id: string }
  /**
   * A text's words, when it shows and its `y`; an overlay's `from`, `to` and
   * `box` (refused for one that `follows`); a sound's `at`.
   */
  | {
      op: "set";
      id: string;
      text?: string;
      from?: number;
      to?: number;
      at?: number;
      y?: number;
      box?: Area;
    }
  /** Moves the captions up or down. Refused when the video has none. */
  | { op: "captions"; y: number }
  /** The library's footage called `name`, whole, at the end; a thread with no video gets one called `video` (#407). */
  | { op: "add"; name: string }
  | FixWord;

/** Asks for a draft of `video` as the thread has it now, or with `full` the full video, copied to the project's `renders/` (#427). Refused with a 409 while the agent is working or one is already on its way. */
export type RenderDraft = { video: string; full?: boolean };

export type GoBack = { version: string };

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
   * restarting one on its way. On a message without `fraction` the page asks for the video again.
   */
  | {
      type: "render";
      thread: string;
      video: string;
      full?: true;
      fraction?: number;
      done?: true;
      error?: string;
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
