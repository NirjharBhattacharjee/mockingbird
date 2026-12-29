/**
 * What the side panel and the dock show (#663). The side panel has tabs:
 * Video, Review, Library and any number of side chats, each chat in its own
 * project. The dock under it has the timeline and the grading pages, and
 * nothing the side panel has. Below 1024 px there's no dock, so Colour is a
 * side panel tab there. Each function gives the layout fields it changes.
 */

export const KINDS = ["video", "colour", "review", "chat", "library"] as const;
export type Kind = (typeof KINDS)[number];

export const NAMES: Record<Kind, string> = {
  video: "Video",
  colour: "Colour",
  review: "Review",
  chat: "Side chat",
  library: "Library",
};

/** The key that opens each while the picker shows. */
export const KEYS: Record<Kind, string> = {
  video: "v",
  colour: "c",
  review: "r",
  chat: "s",
  library: "l",
};

/** An open tab. Its id is its kind, but a side chat's is its own, and it names its project. */
export type Surface = { kind: Kind; id: string; project?: string };

/** The dock's timeline, or its grading pages. */
export type Docked = "timeline" | "colour";

export type Surfaces = {
  /** The side panel's tabs, in order. */
  tabs: Surface[];
  /** The id of the tab the side panel shows. */
  picked?: string;
  /** The side panel shows. */
  panel: boolean;
  /** The dock is open. */
  dock: boolean;
  /** What the dock shows, kept while it's shut: which grading page is `colour-view.ts`'s. */
  docked: Docked;
};

/**
 * A tab of `kind`. A side chat's id is its thread's (#664). Before that it was
 * `chat:` and the project's, which names no thread, so such a tab is let go.
 */
export const surface = (kind: Kind, project?: string, id?: string): Surface =>
  kind === "chat" ? { kind, id: id ?? `chat:${project ?? ""}`, project } : { kind, id: kind };

/** The tabs `project` shows: a side chat only in its own. */
export const visible = (s: Pick<Surfaces, "tabs">, project?: string) =>
  s.tabs.filter((t) => t.kind !== "chat" || t.project === project);

/** The tab the side panel shows in `project`: the picked one, or the first it can. None shows the picker. */
export function shown(s: Pick<Surfaces, "tabs" | "picked">, project?: string) {
  const tabs = visible(s, project);
  return tabs.find((t) => t.id === s.picked) ?? tabs[0];
}

/** Whether the Video tab is the one the side panel shows, at any width. */
export const videoShows = (s: Surfaces, project?: string, _wide?: boolean) =>
  s.panel && shown(s, project)?.kind === "video";

/** The side panel without tab `id`. A picked tab closed hands the pick to its neighbour. */
function without(s: Surfaces, id: string): Partial<Surfaces> {
  const at = s.tabs.findIndex((t) => t.id === id);
  if (at < 0) return {};
  const tabs = s.tabs.filter((t) => t.id !== id);
  return { tabs, picked: s.picked === id ? (tabs[at] ?? tabs[at - 1])?.id : s.picked };
}

/** Opens `t` in the side panel, or picks it if it's open. */
export function openTab(s: Surfaces, t: Surface): Partial<Surfaces> {
  const there = s.tabs.some((x) => x.id === t.id);
  return {
    tabs: there ? s.tabs : [...s.tabs, t],
    picked: t.id,
    panel: true,
  };
}

/**
 * Puts the player on screen, for something in the dock that's judged by it:
 * the side panel opens if it's hidden, and Video is opened and picked.
 */
export const showVideo = (s: Surfaces): Partial<Surfaces> => openTab(s, surface("video"));

export const closeTab = (s: Surfaces, id: string) => without(s, id);

/** `project`'s side chats with none of `chats` left out: a deleted chat's tab goes. */
export function forget(s: Surfaces, project: string, chats: string[]): Partial<Surfaces> {
  const gone = (t: Surface) => t.kind === "chat" && t.project === project && !chats.includes(t.id);
  let out: Partial<Surfaces> = {};
  for (const t of s.tabs.filter(gone)) out = { ...out, ...without({ ...s, ...out }, t.id) };
  return out;
}

/** Picks the side panel's `n`th tab from 0 in `project`, if there's one. */
export function pickNth(s: Surfaces, n: number, project?: string): Partial<Surfaces> {
  const t = visible(s, project)[n];
  return t ? { picked: t.id, panel: true } : {};
}

export const toggleDock = (s: Surfaces): Partial<Surfaces> => ({ dock: !s.dock });

const isSurface = (v: unknown): v is Surface => {
  const t = v as Surface;
  if (!t || typeof t !== "object" || !KINDS.includes(t.kind) || typeof t.id !== "string") {
    return false;
  }
  return t.kind === "chat" ? typeof t.project === "string" : t.id === t.kind;
};

/**
 * Saved tabs, with anything not a tab dropped and each id once. The dock
 * could once show any one of them, saved as `docked`, and that one wasn't a
 * side panel tab while the dock was open. So a saved one that isn't Colour
 * goes back to the side panel, and the dock shows the timeline. Before #663
 * there were no tabs at all, and the dock had one of three of its own (`tab`).
 */
export function surfacesOf(
  saved: Record<string, unknown>,
): Pick<Surfaces, "tabs" | "picked" | "docked"> {
  const old = isSurface(saved.docked) ? saved.docked : undefined;
  const docked =
    saved.docked === "colour" || (old ? old.kind : !saved.docked && saved.tab) === "colour"
      ? "colour"
      : "timeline";
  const tabs: Surface[] = Array.isArray(saved.tabs)
    ? saved.tabs.filter((t, n, all) => isSurface(t) && all.findIndex((x) => x?.id === t.id) === n)
    : [surface("video"), surface("review")];
  const picked = typeof saved.picked === "string" ? saved.picked : tabs[0]?.id;
  const back = saved.dock === true && old && old.kind !== "colour" ? old : undefined;
  if (!back || tabs.some((t) => t.id === back.id)) return { tabs, picked, docked };
  // The player was on screen in the dock, so it's the tab that shows; anything else waits.
  return back.kind === "video"
    ? { tabs: [back, ...tabs], picked: back.id, docked }
    : { tabs: [...tabs, back], picked: picked ?? back.id, docked };
}
