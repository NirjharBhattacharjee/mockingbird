import type { AgentInfo, Project, State, Thread } from "@mockingbird/wire";

/** The time in every page that shows `many`, so "18h" is always 18h. */
export const NOW = Date.UTC(2026, 0, 15, 12);
/**
 * Runs before the page's own script: its clock stops at NOW, and its socket is one the test speaks
 * through with `window.say(message)`, so nothing here waits on a real one.
 */
export const STILL = `(() => {
  const Real = Date;
  window.Date = class extends Real {
    constructor(...a) { super(...(a.length ? a : [${NOW}])); }
    static now() { return ${NOW}; }
  };
  window.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      window.say = (m) => this.onmessage?.({ data: JSON.stringify(m) });
      queueMicrotask(() => this.onopen?.({}));
    }
    send() {}
    close() {}
  };
})()`;

const HOUR = 3_600_000;
const agent = (id: string, name: string): AgentInfo => ({
  id,
  name,
  models: [],
  efforts: [],
  ready: true,
});
const thread = (
  id: string,
  title: string,
  hours: number,
  by = "claude",
  more: Partial<Thread> = {},
): Thread => ({
  id,
  project: "",
  title,
  agent: by,
  running: false,
  waiting: false,
  archived: false,
  updatedAt: NOW - hours * HOUR,
  ...more,
});
const project = (
  id: string,
  name: string,
  dir: string,
  threads: Thread[],
  more: Partial<Project> = {},
): Project => ({
  id,
  name,
  dir,
  videos: [],
  archived: false,
  threads: threads.map((t) => ({ ...t, project: id })),
  ...more,
});

/** Many projects at once, two of them with one name, every agent, and each state a thread can be in. */
export const many = (): State => ({
  agents: [
    agent("claude", "Claude"),
    agent("gemini", "Gemini"),
    agent("opencode", "OpenCode"),
    agent("codex", "Codex"),
    agent("scripted", "Scripted agent"),
  ],
  projects: [
    project("p-low", "youtube", "/Users/me/repos/youtube", [
      thread("low-1", "Cut the pauses and add captions", 72, "gemini"),
    ]),
    project("p-cap", "Youtube", "/Users/me/Movies/mockingbird/Youtube", [
      thread("cap-1", "New thread 2", 18, "opencode"),
      thread("cap-2", "Make a 30 second vertical short from the talk", 480, "claude", {
        model: "haiku",
        effort: "low",
      }),
      thread("cap-done", "First rough cut", 500, "claude", { archived: true }),
    ]),
    project("p-pod", "Podcast episode 12", "/Users/me/Movies/Podcast 12", [
      thread("pod-1", "Trim the intro", 2, "codex", { running: true }),
      thread("pod-asks", "Titles for the episode", 240, "claude", { running: true, waiting: true }),
    ]),
    project("p-trip", "Summer in Lisbon", "/Users/me/Movies/Lisbon", [
      thread("trip-1", "Colour pass", 1, "scripted"),
      thread("trip-side", "Side", 0, "claude", { side: true }),
    ]),
    project("p-empty", "Wedding", "/Users/me/Movies/Wedding", []),
    project("p-old", "Old reel", "/Users/me/Movies/Old reel", [thread("old-1", "Gone", 0)], {
      archived: true,
    }),
  ],
});
