import type { AgentInfo, Item, Project, ServerMessage, State, Thread } from "@mockingbird/wire";
import type { Transport } from "@/lib/transport";
import { fileName } from "@/lib/utils";
import { fakeAgents } from "./fake-agents";
import { fakeHistory } from "./fake-history";
import { fakeLibrary } from "./fake-library";
import { fakeVideo } from "./fake-video";

/**
 * A server that lives in the page, used when the URL has `?fake`, so the UI
 * can be built and screenshotted without the engine. It holds a few projects
 * and one conversation with every kind of item, and a send streams a reply.
 */

/** An item before it has an id and a time. */
type Draft = Item extends infer I ? (I extends Item ? Omit<I, "id" | "at"> : never) : never;

const AGENTS: AgentInfo[] = [
  {
    id: "claude",
    name: "Claude",
    models: ["opus", "sonnet"],
    efforts: ["low", "medium", "high"],
    ready: true,
  },
  { id: "scripted", name: "Scripted agent", models: [], efforts: [], ready: true },
  {
    id: "codex",
    name: "Codex",
    models: [],
    efforts: [],
    ready: false,
    why: "Codex isn't installed on this computer.",
  },
];

const ASK = {
  questions: [
    {
      question: "Which look should the short have?",
      header: "Look",
      multiSelect: false,
      options: [
        { label: "Bright and clean", description: "White captions, soft daylight grade" },
        { label: "Warm film", description: "Grain, warm highlights, serif titles" },
        { label: "Bold and punchy", description: "Big yellow captions, quick zooms" },
      ],
    },
  ],
};

/** A look drawn and the engine asking the user about it (#420): its board is the newest render. */
function looking(at: number): Item[] {
  return [
    { id: "l1", at, kind: "user", text: "Add a title over the intro" },
    { id: "l2", at: at + 5_000, kind: "tool", name: "mcp__mockingbird__look", state: "done" },
    {
      id: "l3",
      at: at + 9_000,
      kind: "question",
      title:
        'Use the Warm studio look for the video "Episode 12"? Every title and graphic is drawn in it. Say yes only if you\'ve seen its look board and want it.',
      tool: "",
      // The engine names the look's file stem so the card shows that look's board.
      input: { look: "look" },
    },
  ];
}

function conversation(start: number): Item[] {
  let n = 0;
  const at = () => start + n++ * 20_000;
  const i = (item: Draft) => ({ ...item, id: `c${n}`, at: at() }) as Item;
  return [
    i({
      kind: "user",
      text: "Cut the pauses and add captions",
      files: ["/Users/me/Movies/interview.mov"],
    }),
    i({
      kind: "text",
      text: "I'll start by **finding the pauses** in `interview.mov`.\n\nWhat I found:\n\n- 14 pauses longer than 0.6 s\n- 23 seconds of silence in all\n- two false starts near the beginning",
    }),
    i({
      kind: "tool",
      name: "mcp__mockingbird__pauses",
      state: "done",
      input: { video: "interview.mov", min: 0.6 },
      output: "14 pauses, 23.4 s in all",
    }),
    i({
      kind: "tool",
      name: "mcp__mockingbird__captions",
      state: "failed",
      input: { video: "interview.mov" },
      output: "There's no transcript yet. Transcribe the video first.",
    }),
    i({
      kind: "question",
      title: "Write the cut version to renders/interview-cut.mp4?",
      tool: "mcp__mockingbird__render",
      input: { out: "renders/interview-cut.mp4", width: 1920, height: 1080 },
      answer: { allow: true },
    }),
    i({ kind: "text", text: "The cut version is ready. It's 4 min 12 s, down from 4 min 35 s." }),
    i({ kind: "end", reason: "finished" }),
    i({ kind: "user", text: "Make it punchier" }),
    i({ kind: "text", text: "I'll tighten the cuts around" }),
    i({ kind: "tool", name: "mcp__mockingbird__pauses", state: "done", input: { min: 0.4 } }),
    // Cut off by Stop: the server ends a tool still running as failed, with nothing back.
    i({ kind: "tool", name: "mcp__mockingbird__render", state: "failed", input: { draft: true } }),
    i({ kind: "end", reason: "stopped" }),
    i({ kind: "user", text: "Try a vertical version for Instagram" }),
    i({ kind: "end", reason: "failed", error: "The agent stopped answering. Try sending again." }),
    i({ kind: "user", text: "Try again, vertical for Instagram" }),
    i({
      kind: "text",
      text: "Before I frame it, pick a look. Here are three that suit an interview:",
    }),
    i({ kind: "tool", name: "mcp__mockingbird__frames", state: "done", input: { every: 2 } }),
    // As Claude asks: the question's tool runs until it's answered.
    i({ kind: "tool", name: "AskUserQuestion", state: "running", input: ASK }),
    i({ kind: "question", title: "Which look?", tool: "AskUserQuestion", input: ASK }),
  ];
}

/** `hold` keeps a reply from saying its last word for as long as it's true, so a test can look at half of one. */
export function fake(
  o: { delay?: number; hold?: () => boolean; save?: () => number } = {},
): Transport {
  const delay = o.delay ?? 40;
  const now = Date.now();
  const thread = (id: string, project: string, title: string, ago: number, more = {}): Thread => ({
    id,
    project,
    title,
    agent: "claude",
    running: false,
    waiting: false,
    archived: false,
    updatedAt: now - ago,
    ...more,
  });
  const projects: Project[] = [
    {
      id: "p1",
      name: "Lisbon interview",
      dir: "/Users/me/Movies/Lisbon interview",
      videos: [{ name: "Interview", file: "interview.mov" }],
      archived: false,
      threads: [
        thread("t1", "p1", "Short for Instagram", 60_000, { running: true, waiting: true }),
        thread("t2", "p1", "Colour pass", 3_600_000),
        thread("t3", "p1", "First rough cut", 86_400_000, { archived: true }),
      ],
    },
    {
      id: "p2",
      name: "Podcast episode 12",
      dir: "/Users/me/Movies/Podcast 12",
      videos: [],
      archived: false,
      threads: [
        thread("t4", "p2", "Trim the intro", 7_200_000),
        thread("t5", "p2", "A short from the middle", 10_800_000),
        thread("t6", "p2", "Titles for the episode", 14_400_000, { running: true, waiting: true }),
      ],
    },
  ];
  const items = new Map<string, Item[]>([
    ["t1", conversation(now - 600_000)],
    ["t6", looking(now - 300_000)],
  ]);
  const listeners = new Set<(m: ServerMessage) => void>();
  /** Each thread's reply that is still being said, by its item's id. Stop takes it out. */
  const replying = new Map<string, string>();
  let ids = 0;

  const emit = (m: ServerMessage) =>
    setTimeout(() => {
      for (const fn of listeners) fn(m);
    }, delay);
  const video = fakeVideo({
    emit,
    // Slow enough for a person, or a test, to see a draft's progress.
    pause: () => new Promise((r) => setTimeout(r, delay * 5)),
    hold: o.hold,
  });
  const history = fakeHistory(video.made);
  const library = fakeLibrary({
    emit,
    clip: video.clip,
    pause: () => new Promise((r) => setTimeout(r, delay)),
    hold: o.hold,
  });
  const snapshot = (): State =>
    structuredClone({
      projects: projects.map((p) => ({
        ...p,
        threads: [...p.threads].sort((a, b) => b.updatedAt - a.updatedAt),
      })),
      agents: AGENTS,
    });
  const find = (id: string) => {
    for (const p of projects) for (const t of p.threads) if (t.id === id) return t;
    throw new Error("That conversation is gone.");
  };
  /** As the server does, a change by hand or a draft is refused while the agent works. */
  const idle = (id: string) => {
    const t = find(id);
    if (t.running || t.waiting) throw new Error("Wait for the agent to finish first.");
  };
  const change = (id: string, c: Partial<Thread>) => {
    Object.assign(find(id), c, { updatedAt: Date.now() });
    emit({ type: "state", state: snapshot() });
  };
  const put = (thread: string, item: Item) => {
    const list = items.get(thread) ?? [];
    const at = list.findIndex((i) => i.id === item.id);
    items.set(thread, at < 0 ? [...list, item] : list.with(at, item));
    emit({ type: "item", thread, item });
  };
  const add = (thread: string, item: Draft) =>
    put(thread, { ...item, id: `f${++ids}`, at: Date.now() } as Item);

  /** Streams `text` word by word, then ends the turn, unless it's stopped or another reply starts first. */
  const reply = async (thread: string, text: string) => {
    const id = `f${++ids}`;
    replying.set(thread, id);
    put(thread, { id, at: Date.now(), kind: "text", text: "" });
    const words = text.split(/(?<= )/);
    const pause = () => new Promise((r) => setTimeout(r, delay));
    for (const [n, word] of words.entries()) {
      await pause();
      // A held reply waits here, before its last word.
      while (n === words.length - 1 && o.hold?.() && replying.get(thread) === id) await pause();
      if (replying.get(thread) !== id) return;
      const list = items.get(thread) ?? [];
      items.set(
        thread,
        list.map((i) => (i.id === id && i.kind === "text" ? { ...i, text: i.text + word } : i)),
      );
      emit({ type: "delta", thread, id, text: word });
    }
    replying.delete(thread);
    add(thread, { kind: "end", reason: "finished" });
    change(thread, { running: false, waiting: false });
  };

  return {
    state: async () => snapshot(),
    newProject: async (p) => {
      // Not p1 or t1: the projects and threads above have those.
      const id = `project-${++ids}`;
      const name = "name" in p ? p.name : fileName(p.folder);
      projects.unshift({ id, name, dir: "", videos: [], archived: false, threads: [] });
      emit({ type: "state", state: snapshot() });
      return { project: id };
    },
    changeProject: async (id, c) => {
      Object.assign(projects.find((p) => p.id === id) ?? {}, c);
      emit({ type: "state", state: snapshot() });
    },
    newThread: async (project, t) => {
      const id = `thread-${++ids}`;
      // As the server does, with no agent named a conversation starts as the last one used
      // did, in this project and else anywhere, while that agent is installed (#413).
      const used = (ts: Thread[]) =>
        ts
          .filter((x) => AGENTS.some((a) => a.id === x.agent && a.ready))
          .reduce<Thread | undefined>(
            (a, b) => (a && a.updatedAt >= b.updatedAt ? a : b),
            undefined,
          );
      const mine = projects.find((p) => p.id === project)?.threads;
      const last =
        t.agent === undefined
          ? (used(mine ?? []) ?? used(projects.flatMap((p) => p.threads)))
          : undefined;
      const { title = "", agent = last?.agent ?? "claude", model = last?.model, effort } = t;
      const row = thread(id, project, title, 0, {
        agent,
        model,
        effort: effort ?? last?.effort,
        updatedAt: Date.now(),
      });
      mine?.push(row);
      emit({ type: "state", state: snapshot() });
      return { thread: id };
    },
    changeThread: async (id, { model, effort, ...c }) => {
      const to: Partial<Thread> = c;
      // null is back to the agent's default. A setting the change doesn't name stays as it is.
      if (model !== undefined) to.model = model ?? undefined;
      if (effort !== undefined) to.effort = effort ?? undefined;
      change(id, to);
    },
    send: async (id, s) => {
      // As the server does, a second message while the agent works is refused (#411).
      if (find(id).running) {
        throw new Error("The agent is still working in this thread. Wait for it, or stop it.");
      }
      add(id, { kind: "user", text: s.text, files: s.files });
      change(id, { running: true, title: find(id).title || s.text.slice(0, 48) });
      reply(
        id,
        `On it. Here's my plan for **${s.text}**:\n\n1. Watch the footage\n2. Make the edit\n3. Show you the result`,
      );
    },
    stop: async (id) => {
      replying.delete(id);
      add(id, { kind: "end", reason: "stopped" });
      change(id, { running: false, waiting: false });
    },
    answer: async (id, a) => {
      const question = items.get(id)?.find((i) => i.id === a.question);
      if (question?.kind !== "question") throw new Error("That question was already answered.");
      put(id, { ...question, answer: a.answer });
      change(id, { waiting: false });
      reply(id, a.answer.allow ? "Thanks, carrying on with that." : "All right, I won't.");
    },
    video: (id) => video.video(id),
    back: async (id, g) => history.back(id, g.version),
    keep: (id) => video.keep(id),
    edit: async (id, e) => {
      idle(id);
      await new Promise((r) => setTimeout(r, o.save?.() ?? 0));
      history.note(id);
      await video.edit(id, e);
    },
    render: async (id, r) => {
      idle(id);
      await video.render(id, r.video);
    },
    library: (project) => library.library(project),
    addFiles: (project, files) => library.addFiles(project, files),
    changeFile: (project, what, file) => library.changeFile(project, what, file),
    upload: async (file) => `/uploads/${file.name}`,
    agents: async () => fakeAgents(AGENTS),
    // The fake is in the page itself, so it can't be out of reach.
    link: () => () => {},
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    watch: (thread) => emit({ type: "thread", thread, items: items.get(thread) ?? [] }),
    unwatch: () => {},
  };
}
