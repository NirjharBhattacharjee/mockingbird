import type {
  AgentsReport,
  AnswerQuestion,
  CaptionWords,
  ClientMessage,
  ColourNote,
  ColourNotes,
  GoBack,
  HandEdit,
  Imported,
  Library,
  LibraryFile,
  NewProject,
  NewThread,
  ProjectChange,
  RenderDraft,
  Send,
  ServerMessage,
  State,
  Stays,
  ThreadChange,
  ThreadVideo,
  Wave,
} from "@mockingbird/wire";

/**
 * Whether the page can reach mockingbird (#414): `down` while nothing
 * answers, `expired` once a newer start of it, with its new token, refuses
 * this page. A new token comes only from a new link, never by itself.
 */
export type Link = "up" | "down" | "expired";

export const DOWN =
  "mockingbird isn't running. Run mockingbird workspace again, then open the link it prints.";
export const EXPIRED =
  "mockingbird has started again, with a new link. Open the workspace from the link it printed.";

const GONE = "That thread isn't there any more.";

/** Everything the page asks of the server, so the fake in src/dev can stand in for it. */
export type Transport = {
  state(): Promise<State>;
  /** Opens Apple's installer on this Mac, for what `State.needs` says is missing (#1361). */
  installTools(): Promise<void>;
  /** `already` when the folder was open in the list before (#410). */
  newProject(p: NewProject): Promise<{ project: string; already?: true }>;
  changeProject(id: string, c: ProjectChange): Promise<void>;
  newThread(project: string, t: NewThread): Promise<{ thread: string }>;
  changeThread(id: string, c: ThreadChange): Promise<void>;
  /** Deletes a thread with its folder and conversation. Refused while its agent works, and with `safe` when it has something to lose or isn't settled. */
  deleteThread(id: string, safe?: true): Promise<void>;
  /** The most bytes deleting a settled thread would give back: another can share some of them (#1362). */
  size(thread: string): Promise<number>;
  /** Takes a `removable` project off the list, with its threads and their conversations (#1362). */
  removeProject(id: string): Promise<void>;
  send(thread: string, s: Send): Promise<void>;
  stop(thread: string): Promise<void>;
  answer(thread: string, a: AnswerQuestion): Promise<void>;
  /**
   * The video beside a thread, with its newest `shown` versions (the server's own number if
   * left out). An error with `status` 404 means this server has no such side.
   */
  video(thread: string, shown?: number): Promise<ThreadVideo>;
  /** A video's caption words, as the engine hears them, with any fixes in (#408). */
  captions(thread: string, video: string): Promise<CaptionWords>;
  /** A file's sound wave, at the address a bar has for it (`Bar.wave`). */
  wave(address: string): Promise<Wave>;
  back(thread: string, g: GoBack): Promise<void>;
  keep(thread: string, leave?: string[]): Promise<void>;
  /** The files that keeping the thread, or deleting it, wouldn't bring to the project (#1070). */
  stays(thread: string, what: "keep" | "delete"): Promise<Stays>;
  /** A change made by hand on the timeline, saved as one version. */
  edit(thread: string, e: HandEdit): Promise<void>;
  /** Starts a draft; its progress comes as `render` messages. */
  render(thread: string, r: RenderDraft): Promise<void>;
  /** Stops the video being made, leaving no half-made file; a preview waiting for it starts. */
  stopRender(thread: string): Promise<void>;
  library(project: string): Promise<Library>;
  /** Brings files on this computer into a project's library by their paths, and says what became of each. */
  addFiles(project: string, files: string[], keep?: boolean): Promise<Imported[]>;
  /** Removes a file from a project's library, or renames it with `to`. Refused while a video uses it. */
  changeFile(project: string, what: "remove" | "rename", file: LibraryFile): Promise<void>;
  /** Puts a file from the browser on this computer and gives its path. */
  upload(file: File): Promise<string>;
  /** Removes the copy `upload` made of an attachment taken off a message, unless something names it. */
  discard(path: string): Promise<void>;
  /** The user's agents and what they used. */
  agents(): Promise<AgentsReport>;
  /** What's kept about colour from one video to the next. */
  colourNotes(): Promise<ColourNotes>;
  /** The user's yes to a note, or `forget`, of the note as the page showed it; answers the notes left. */
  changeColourNote(what: "yes" | "forget", note: ColourNote): Promise<ColourNotes>;
  /** The page's saved settings, `{}` before any. */
  prefs(): Promise<Record<string, unknown>>;
  /** Sets the names in `p` on the saved settings (null takes one off), at most 16 KB; answers them all. */
  mergePrefs(p: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Each change in whether the page can reach mockingbird; returns the way to stop listening. */
  link(fn: (l: Link) => void): () => void;
  /** Every message from the server; returns the way to stop listening. */
  subscribe(fn: (m: ServerMessage) => void): () => void;
  watch(thread: string): void;
  unwatch(thread: string): void;
};

/** Asks for `path`; a refusal is thrown, in the server's words. */
async function ask(path: string, init?: RequestInit): Promise<Response> {
  // A fetch that gets no answer fails with the browser's own words, such as "Failed to fetch".
  const res = await fetch(path, { credentials: "same-origin", ...init }).catch(() => {
    throw Object.assign(new Error(DOWN), { status: 0 });
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message =
      body?.error ??
      (res.status === 403 ? EXPIRED : `The workspace didn't answer (${res.status}).`);
    throw Object.assign(new Error(message), { status: res.status });
  }
  return res;
}

const call = async <T>(path: string, init?: RequestInit): Promise<T> =>
  (await ask(path, init)).json().catch(() => ({}));

const post = <T = unknown>(path: string, body: unknown) =>
  call<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const id = encodeURIComponent;

/** Puts a file from the browser on this computer and gives its path. */
export async function upload(file: File): Promise<string> {
  try {
    const up = await call<{ path: string }>(`/api/uploads?name=${id(file.name)}`, {
      method: "POST",
      // The server takes a file only as plain bytes, whatever kind of file it is.
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
    return up.path;
  } catch (e) {
    if ((e as { status?: number }).status !== 0) throw e;
    // No answer can also mean the browser couldn't read the file: a folder, or one moved since.
    // Read as a stream: a file moved since has a size of 0 in Chrome, so a slice of it reads fine.
    await file
      .stream()
      .getReader()
      .read()
      .catch(() => {
        throw new Error(
          `${file.name} couldn't be read. If it's a folder, drop the files in it instead.`,
        );
      });
    throw e;
  }
}

/** The server this page came from: HTTP for changes, one WebSocket for what happens. */
export function http(): Transport {
  const listeners = new Set<(m: ServerMessage) => void>();
  const linked = new Set<(l: Link) => void>();
  /**
   * How many of the page's views watch each thread. The open thread and the side chat can be
   * one thread (a link to it), and a thread taken away unmounts one view before the other:
   * the server is told to stop only once the last of them lets go (#558).
   */
  const watching = new Map<string, number>();
  /** Those opened while there was no socket to say so on (#443). */
  const unsaid = new Set<string>();
  let socket: WebSocket | undefined;
  let wait = 500;
  let link: Link = "up";
  /** The state the server last sent: it sends one as the socket opens, which can be before the page listens. */
  let sent: State | undefined;
  /** The threads this page asked to delete, each with whether it went, known once that's answered. */
  const deleting = new Map<string, Promise<boolean>>();
  const set = (l: Link) => {
    if (l === link) return;
    link = l;
    for (const fn of linked) fn(l);
  };

  /** False when there's no open socket to say it on. */
  const say = (m: ClientMessage) => {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(m));
    return true;
  };

  /** Waits for the answer to `asked`, which deletes `threads`. */
  const remove = async (threads: string[], asked: Promise<unknown>) => {
    const went = asked.then(
      () => true,
      () => false,
    );
    for (const t of threads) deleting.set(t, went);
    await asked;
  };

  /**
   * Asks something about a thread, but not while it's being deleted: the server does that in one
   * go, so an ask that comes meanwhile finds the thread gone, and the browser logs an error (#1417).
   */
  const about = async <T>(t: string, what: string) => {
    await there(t);
    return call<T>(`/api/threads/${id(t)}/${what}`);
  };
  const there = async (t: string) => {
    if (await deleting.get(t)) throw Object.assign(new Error(GONE), { status: 404 });
  };

  const connect = () => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/api/ws`);
    socket = ws;
    ws.onopen = () => {
      wait = 500;
      set("up");
      // The server forgets what a closed socket watched, so say it again: not a new opening,
      // unless the server never heard of it.
      for (const thread of watching.keys()) {
        say({ type: "watch", thread, ...(!unsaid.delete(thread) && { again: true }) });
      }
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.type === "state") sent = m.state;
      for (const fn of listeners) fn(m);
    };
    ws.onclose = async () => {
      if (socket !== ws) return;
      // A closed socket doesn't say why. Nothing answering is down; a refusal is a newer start.
      const res = await fetch("/api/state", { credentials: "same-origin" }).catch(() => undefined);
      if (res?.status === 403) return set("expired");
      if (!res?.ok) set("down");
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 10_000);
    };
  };
  connect();

  return {
    // One lost request isn't mockingbird gone: while the socket is open, what came on it is current (#1276).
    state: () =>
      call<State>("/api/state").catch((e) => {
        if (e.status === 0 && sent && socket?.readyState === WebSocket.OPEN) return sent;
        throw e;
      }),
    installTools: async () => void (await post("/api/needs/install", {})),
    newProject: (p) => post("/api/projects", p),
    changeProject: async (p, c) => void (await post(`/api/projects/${id(p)}`, c)),
    newThread: (p, t) => post(`/api/projects/${id(p)}/threads`, t),
    changeThread: async (t, c) => void (await post(`/api/threads/${id(t)}`, c)),
    deleteThread: (t, safe) => remove([t], post(`/api/threads/${id(t)}/delete`, { safe })),
    size: async (t) => (await about<{ bytes: number }>(t, "size")).bytes,
    removeProject: (p) => {
      const its = sent?.projects.find((x) => x.id === p)?.threads.map((t) => t.id) ?? [];
      return remove(its, call(`/api/projects/${id(p)}`, { method: "DELETE" }));
    },
    send: async (t, s) => void (await post(`/api/threads/${id(t)}/send`, s)),
    stop: async (t) => void (await post(`/api/threads/${id(t)}/stop`, {})),
    answer: async (t, a) => void (await post(`/api/threads/${id(t)}/answer`, a)),
    video: (t, n) => about<ThreadVideo>(t, `video${n ? `?shown=${n}` : ""}`),
    captions: (t, v) => about<CaptionWords>(t, `captions?video=${id(v)}`),
    wave: async (address) => {
      await there(decodeURIComponent(address.split("/")[3] ?? ""));
      return new Uint8Array(await (await ask(address)).arrayBuffer());
    },
    back: async (t, g) => void (await post(`/api/threads/${id(t)}/back`, g)),
    keep: async (t, leave) => void (await post(`/api/threads/${id(t)}/keep`, { leave })),
    stays: (t, what) => about<Stays>(t, `stays?for=${what}`),
    edit: async (t, e) => void (await post(`/api/threads/${id(t)}/edit`, e)),
    render: async (t, r) => void (await post(`/api/threads/${id(t)}/render`, r)),
    stopRender: async (t) => void (await post(`/api/threads/${id(t)}/stop-render`, {})),
    library: (p) => call<Library>(`/api/projects/${id(p)}/library`),
    addFiles: async (p, files, keep) =>
      (await post<{ files: Imported[] }>(`/api/projects/${id(p)}/library`, { files, keep })).files,
    changeFile: async (p, what, file) =>
      void (await post(`/api/projects/${id(p)}/library/${what}`, file)),
    upload,
    discard: async (path) => void (await post("/api/uploads/discard", { path })),
    agents: () => call<AgentsReport>("/api/agents"),
    colourNotes: () => call<ColourNotes>("/api/colour-notes"),
    changeColourNote: (what, note) => post(`/api/colour-notes/${what}`, note),
    prefs: () => call<Record<string, unknown>>("/api/prefs"),
    mergePrefs: (p) =>
      call<Record<string, unknown>>("/api/prefs", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(p),
      }),
    link: (fn) => {
      linked.add(fn);
      return () => linked.delete(fn);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    watch: (thread) => {
      watching.set(thread, (watching.get(thread) ?? 0) + 1);
      if (!say({ type: "watch", thread })) unsaid.add(thread);
    },
    unwatch: (thread) => {
      const n = (watching.get(thread) ?? 0) - 1;
      if (n > 0) return void watching.set(thread, n);
      watching.delete(thread);
      unsaid.delete(thread);
      say({ type: "unwatch", thread });
    },
  };
}
