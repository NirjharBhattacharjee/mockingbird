/**
 * What the side panel and the dock show (#663). The side panel has four tabs
 * that are always there, each with one job: Video, Files, Side chat and
 * Changes. The dock under it has the timeline and the grading pages, and
 * nothing the side panel has. Below 1024 px there's no dock, so Colour is a
 * fifth tab there. Each function gives the layout fields it changes.
 */

/** The tabs in their order. In code and in saved settings Files is `library` and Changes is `review`. */
export const KINDS = ["video", "library", "chat", "review", "colour"] as const;
export type Kind = (typeof KINDS)[number];

export const NAMES: Record<Kind, string> = {
  video: "Video",
  library: "Files",
  chat: "Side chat",
  review: "Changes",
  colour: "Colour",
};

/** The dock's timeline, or its grading pages. */
export type Docked = "timeline" | "colour";

export type Surfaces = {
  /** The tab the side panel shows. */
  picked: Kind;
  /** The side chat each project shows, by the project's id. With none, it's the latest. */
  chats: Record<string, string>;
  /** The side panel shows. */
  panel: boolean;
  /** The dock is open. */
  dock: boolean;
  /** What the dock shows, kept while it's shut: which grading page is `colour-view.ts`'s. */
  docked: Docked;
};

/** The side panel's tabs: at 1024 px and wider (`wide`) Colour is the dock's. */
export const tabsAt = (wide: boolean): readonly Kind[] =>
  wide ? KINDS.filter((k) => k !== "colour") : KINDS;

/** Whether the Video tab is the one the side panel shows. */
export const videoShows = (s: Pick<Surfaces, "panel" | "picked">) =>
  s.panel && s.picked === "video";

/** Picks a tab, opening the side panel if it's hidden. */
export const openTab = (picked: Kind) => ({ picked, panel: true }) satisfies Partial<Surfaces>;

/**
 * Puts the player on screen, for something in the dock that's judged by it.
 * It never moves the keyboard, which stays in the dock.
 */
export const showVideo = (_s: Surfaces): Partial<Surfaces> => openTab("video");

/** How many projects' side chats are kept: the engine takes 16 KB of settings in all. */
const KEPT = 50;

/** Keeps `chat` as the one `project` shows. */
export function keepChat(s: Pick<Surfaces, "chats">, project: string, chat: string) {
  const rest = Object.entries(s.chats).filter(([p]) => p !== project);
  return { chats: Object.fromEntries([...rest.slice(1 - KEPT), [project, chat]]) };
}

/** The side chats kept in `saved`, which can be anything. */
export const chatsIn = (saved: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}).filter(
      ([, id]) => typeof id === "string",
    ),
  );

/**
 * The side chats to save: the one this window kept last, or `all` it has, on top of what's
 * `saved` now. Another window may have kept another project's since this one read them.
 */
export function chatsOver(saved: unknown, chats: Surfaces["chats"], all = false) {
  let s = { chats: chatsIn(saved) };
  // `keepChat` puts the one it keeps last.
  for (const [project, chat] of Object.entries(chats).slice(all ? 0 : -1))
    s = keepChat(s, project, chat);
  return s.chats;
}

/** Picks the Side chat tab, on `chat`. */
export const openChat = (s: Surfaces, project: string, chat: string): Partial<Surfaces> => ({
  ...openTab("chat"),
  ...keepChat(s, project, chat),
});

export const toggleDock = (s: Surfaces): Partial<Surfaces> => ({ dock: !s.dock });

/** A tab as it was saved while tabs could be opened and closed: a side chat's `id` is its own. */
type OldTab = { kind: Kind; id: string; project?: string };
const isOldTab = (v: unknown): v is OldTab => {
  const t = v as OldTab;
  if (!t || typeof t !== "object" || !KINDS.includes(t.kind) || typeof t.id !== "string") {
    return false;
  }
  return t.kind === "chat" ? typeof t.project === "string" : t.id === t.kind;
};

/**
 * What's saved, in any shape it has had. Before the four fixed tabs there was
 * a list of open ones (`tabs`), and `picked` was the id of one: a kind, or a
 * side chat's own id, which now picks Side chat on that chat. `tabs` is read
 * and never written, so an older page still finds its own list, and in it no
 * tab called "chat", so it shows its first. Before that the dock could show
 * any one tab, saved as `docked`: the player on screen in it is the tab that
 * shows, and anything else gives way to what's picked. Before #663 there were
 * no tabs at all, and the dock had one of three of its own (`tab`).
 */
export function surfacesOf(
  saved: Record<string, unknown>,
): Pick<Surfaces, "picked" | "chats" | "docked"> {
  const old = isOldTab(saved.docked) ? saved.docked : undefined;
  const docked =
    saved.docked === "colour" || (old ? old.kind : !saved.docked && saved.tab) === "colour"
      ? "colour"
      : "timeline";
  const back = saved.dock === true && old && old.kind !== "colour" ? old : undefined;
  const tabs = [...(Array.isArray(saved.tabs) ? saved.tabs : []), back].filter(isOldTab);
  const picked =
    back?.kind === "video"
      ? back
      : typeof saved.picked === "string"
        ? (tabs.find((t) => t.id === saved.picked) ?? { kind: saved.picked as Kind, id: "" })
        : tabs[0];
  const chats = chatsIn(saved.chats);
  return {
    picked: picked && KINDS.includes(picked.kind) ? picked.kind : "video",
    // Until #664 a chat's tab was `chat:` and its project's id, which names no chat.
    chats:
      picked?.kind === "chat" && picked.project && !picked.id.startsWith("chat:")
        ? keepChat({ chats }, picked.project, picked.id).chats
        : chats,
    docked,
  };
}
