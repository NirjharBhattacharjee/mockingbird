import type { Answer, Effort } from "@mockingbird/agents/types";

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
 *   POST /api/projects                  NewProject      → { project: id }
 *   POST /api/projects/:id              ProjectChange   → {}
 *   POST /api/projects/:id/threads      NewThread       → { thread: id }
 *   POST /api/threads/:id               ThreadChange    → {}
 *   POST /api/threads/:id/send          Send            → {}
 *   POST /api/threads/:id/stop          {}              → {}
 *   POST /api/threads/:id/answer        AnswerQuestion  → {}
 *   GET  /api/threads/:id/video         Video's side of a thread → ThreadVideo
 *   GET  /api/threads/:id/still?file=&t=&w=   one frame of a source file → image/jpeg
 *   GET  /api/threads/:id/output?name=  a render, with Range → the video file
 *   POST /api/threads/:id/back          GoBack          → {}
 *   POST /api/threads/:id/keep          {}              → {}
 *   POST /api/uploads?name=<file name>  the file's bytes → { path }
 *   GET  /api/ws                        a WebSocket: ClientMessage up, ServerMessage down
 *   GET  anything else                  the page
 */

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
};

export type Project = {
  id: string;
  name: string;
  dir: string;
  videos: Video[];
  archived: boolean;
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
  /** True when the thread's edit differs from the project's own, so keeping it would change something. */
  canKeep: boolean;
};

/** A rendered file. `draft` is a quick preview at half the size. */
export type Output = { name: string; url: string; at: number; bytes: number; draft: boolean };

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
};

/** Something on a timeline: where it starts, how long it lasts, what to call it, and a frame of it when it has one. */
export type Bar = { id: string; start: number; length: number; label: string; still?: string };

export type GoBack = { version: string };

/**
 * What the desktop app adds to the page, as `window.mockingbirdDesktop`. A
 * plain browser has none of it: there a folder is typed as a path, and an
 * attached file is uploaded.
 */
export type Desktop = {
  /** A folder the user picked in the system's dialog, or undefined if they closed it. */
  pickFolder(): Promise<string | undefined>;
  /** Files the user picked in the system's dialog; none if they closed it. */
  pickFiles(): Promise<string[]>;
  /** Where a file dropped on the window is on this computer. */
  pathOf(file: File): string | undefined;
};

/**
 * The page says it's showing real state by setting
 * `document.documentElement.dataset.ready = "true"` once the first `state`
 * message has been drawn. The desktop app's smoke test and the browser
 * tests wait for it.
 */
export const READY = "ready";

/** Page to server, over the WebSocket. Watching a thread gets its `thread` snapshot, then its changes. */
export type ClientMessage = { type: "watch"; thread: string } | { type: "unwatch"; thread: string };

/** Server to page, over the WebSocket. */
export type ServerMessage =
  /** On connecting, and whenever a project or a thread's row changes. */
  | { type: "state"; state: State }
  /** A watched thread's whole conversation so far. */
  | { type: "thread"; thread: string; items: Item[] }
  /** A new item, or one that changed, by its id. */
  | { type: "item"; thread: string; item: Item }
  /** More text on the end of a `text` item. */
  | { type: "delta"; thread: string; id: string; text: string };

/** A thread's conversation after one more message about it. Messages about other threads change nothing. */
export function apply(items: Item[], thread: string, m: ServerMessage): Item[] {
  if (m.type === "state" || m.thread !== thread) return items;
  if (m.type === "thread") return m.items;
  if (m.type === "item") {
    const at = items.findIndex((i) => i.id === m.item.id);
    return at < 0 ? [...items, m.item] : items.with(at, m.item);
  }
  return items.map((i) =>
    i.id === m.id && i.kind === "text" ? { ...i, text: i.text + m.text } : i,
  );
}
