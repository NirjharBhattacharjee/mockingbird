import type { AgentInfo, Item, Project, ServerMessage, State, Thread } from "@mockingbird/wire";
import type { Transport } from "@/lib/transport";
import { fileName } from "@/lib/utils";
import { fakeAgents } from "./fake-agents";
import { fakeCaptions } from "./fake-captions";
import { fakeColourNotes } from "./fake-colour-notes";
import { conversation, type Draft, looking } from "./fake-conversation";
import { agentGrades } from "./fake-grade";
import { fakeHistory } from "./fake-history";
import { fakeLibrary } from "./fake-library";
import { NEEDS } from "./fake-needs";
import * as room from "./fake-room";
import { fakeVideo } from "./fake-video";
import { fakeWave } from "./fake-wave";

/**
 * A server that lives in the page, used when the URL has `?fake`, so the UI
 * can be built and screenshotted without the engine. It holds a few projects
 * and one conversation with every kind of item, and a send streams a reply.
 */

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

/** `needs` is a reason in `NEEDS`, for the bar that says what this computer is missing. `hold` keeps a reply from saying its last word for as long as it's true, so a test can look at half of one. */
export function fake(
  o: { delay?: number; hold?: () => boolean; save?: () => number; needs?: string } = {},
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
        thread("t7", "p2", "Cold open, first try", 172_800_000, { archived: true }),
      ],
    },
    ...room.missing(thread),
  ];
  let prefs: Record<string, unknown> = {};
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
  const captions = fakeCaptions();
  const history = fakeHistory(video.made, captions);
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
      ...(o.needs && { needs: NEEDS[o.needs] }),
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
  const stopFirst = (t: Thread, before: string) => {
    if (t.running || t.waiting) throw new Error(`Stop the agent before ${before}.`);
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
    const pause = async () => {
      await new Promise((r) => setTimeout(r, delay));
      // A step the agent finishes with its turn still going.
      if (replying.get(thread) !== id || !agentGrades(video.made(thread), "agentStep")) return;
      add(thread, { kind: "tool", name: "mcp__mockingbird__edit", state: "done" });
    };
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
    agentGrades(video.made(thread));
    add(thread, { kind: "end", reason: "finished" });
    change(thread, { running: false, waiting: false });
  };

  return {
    state: async () => snapshot(),
    installTools: async () => {},
    newProject: async (p) => {
      // Not p1 or t1: the projects and threads above have those.
      // As the server does, a folder that's already open is gone to, and said so (#410).
      const open = "folder" in p && projects.find((x) => x.dir === p.folder && !x.archived);
      if (open) return { project: open.id, already: true };
      const id = `project-${++ids}`;
      const name = "name" in p ? p.name : fileName(p.folder);
      const dir = "folder" in p ? p.folder : "";
      projects.unshift({ id, name, dir, videos: [], archived: false, threads: [] });
      emit({ type: "state", state: snapshot() });
      return { project: id };
    },
    changeProject: async (id, c) => {
      if (c.archived) {
        for (const t of projects.find((p) => p.id === id)?.threads ?? []) {
          stopFirst(t, "archiving this project");
        }
      }
      Object.assign(projects.find((p) => p.id === id) ?? {}, c);
      emit({ type: "state", state: snapshot() });
    },
    newThread: async (project, t) => {
      // A browser test sets window.holdThread to keep a new thread or side chat from being made.
      while ((globalThis as { holdThread?: boolean }).holdThread) {
        await new Promise((r) => setTimeout(r, delay));
      }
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
      // Numbered, as the server does, until the first message names it (#410). A side chat,
      // a new one each time (#664), takes no number.
      const taken = new Set(mine?.filter((x) => !x.side).map((x) => x.title));
      let k = taken.size + 1;
      while (taken.has(`New thread ${k}`)) k++;
      const {
        title = t.side ? "New thread" : `New thread ${k}`,
        agent = last?.agent ?? "claude",
        model = last?.model,
        effort,
      } = t;
      const row = thread(id, project, title, 0, {
        agent,
        model,
        effort: effort ?? last?.effort,
        updatedAt: Date.now(),
        ...(t.side && { side: true }),
      });
      mine?.push(row);
      emit({ type: "state", state: snapshot() });
      return { thread: id };
    },
    changeThread: async (id, { model, effort, ...c }) => {
      if (c.archived) stopFirst(find(id), "settling this thread");
      const to: Partial<Thread> = c;
      // null is back to the agent's default. A setting the change doesn't name stays as it is.
      if (model !== undefined) to.model = model ?? undefined;
      if (effort !== undefined) to.effort = effort ?? undefined;
      change(id, to);
    },
    size: async (id) => room.size(id),
    removeProject: async (id) => {
      const at = projects.findIndex((p) => p.id === id && p.removable);
      if (at < 0) throw new Error("That project's folder is still there.");
      projects.splice(at, 1);
      emit({ type: "state", state: snapshot() });
    },
    deleteThread: async (id, safe) => {
      const t = find(id);
      if (safe && !room.stays(id, "delete").safe) {
        throw new Error("It may hold something that isn't in the project.");
      }
      stopFirst(t, "deleting this thread");
      for (const p of projects) p.threads = p.threads.filter((t) => t.id !== id);
      items.delete(id);
      emit({ type: "state", state: snapshot() });
    },
    send: async (id, s) => {
      // As the server does, a second message while the agent works is refused (#411).
      if (find(id).running) {
        throw new Error("The agent is still working in this thread. Wait for it, or stop it.");
      }
      // As the daemon does, only the first message names the thread.
      const first = !(items.get(id) ?? []).some((i) => i.kind === "user");
      add(id, { kind: "user", text: s.text, files: s.files });
      change(id, {
        running: true,
        title:
          first && /^New thread( \d+)?$/.test(find(id).title)
            ? s.text.slice(0, 48)
            : find(id).title,
      });
      if (s.text === "Ask me") {
        // A turn that stops to ask, for a test to look at a thread or a side chat that waits.
        add(id, { kind: "question", title: "Go ahead with it?", tool: "render", input: {} });
        return change(id, { waiting: true });
      }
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
    video: async (id) => {
      // A browser test sets window.holdVideo to look at a thread before its video comes back.
      while ((globalThis as { holdVideo?: boolean }).holdVideo)
        await new Promise((r) => setTimeout(r, delay));
      return video.video(id);
    },
    captions: (id, name) => captions.words(id, name),
    wave: fakeWave,
    back: async (id, g) => history.back(id, g.version),
    keep: (id) => video.keep(id),
    stays: async (id, what) => room.stays(id, what),
    edit: async (id, e) => {
      idle(id);
      await new Promise((r) => setTimeout(r, o.save?.() ?? 0));
      // A browser test sets window.holdEdit to keep a change out, and window.refuseEdit to refuse the next one.
      const g = globalThis as { holdEdit?: boolean; refuseEdit?: boolean };
      while (g.holdEdit) await new Promise((r) => setTimeout(r, delay));
      if (g.refuseEdit) {
        delete g.refuseEdit;
        throw new Error("That change couldn't be saved.");
      }
      const fixed = captions.fix(id, e);
      history.note(id);
      await video.edit(id, e);
      fixed();
    },
    render: async (id, r) => {
      idle(id);
      await video.render(id, r.video, r.full || undefined);
    },
    stopRender: async (id) => video.stop(id),
    library: (project) => library.library(project),
    addFiles: (project, files) => library.addFiles(project, files),
    changeFile: (project, what, file) => library.changeFile(project, what, file),
    upload: async (file) => `/uploads/${file.name}`,
    discard: async (path) => {
      const g = globalThis as { discarded?: string[] };
      g.discarded = [...(g.discarded ?? []), path];
    },
    agents: async () => fakeAgents(AGENTS),
    ...fakeColourNotes(now),
    // As the server does: the names set on what's saved, null taking one off, at most 16 KB.
    prefs: async () => structuredClone(prefs),
    mergePrefs: async (p) => {
      const next = { ...prefs, ...structuredClone(p) };
      for (const [k, v] of Object.entries(p)) if (v === null) delete next[k];
      if (JSON.stringify(next).length > 16_384) throw new Error("Settings are at most 16 KB.");
      prefs = next;
      return structuredClone(prefs);
    },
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
