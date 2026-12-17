/**
 * What the side panel and the dock show (#663): the side panel's open tabs
 * and the one picked, and the one thing in the dock. Video, Colour, Review
 * and Library are each in one place: opening one in the dock takes it out
 * of the side panel, and the other way round. There's one player, so two
 * Video tabs would fight over it. Side chats can be any number, each in its
 * own project. Each function gives the layout fields it changes.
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

export type Surfaces = {
  /** The side panel's tabs, in order. */
  tabs: Surface[];
  /** The id of the tab the side panel shows. */
  picked?: string;
  /** The side panel shows. */
  panel: boolean;
  /** The dock is open. */
  dock: boolean;
  /** What the dock shows, kept while it's shut. */
  docked: Surface;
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

/**
 * Whether the Video tab is on screen: in the open dock, or picked in the shown side panel. The dock
 * is only drawn at 1024 px and wider (`wide`), so narrower it shows nothing, open or not.
 */
export const videoShows = (s: Surfaces, project: string | undefined, wide: boolean) =>
  (wide && s.dock && s.docked.kind === "video") || (s.panel && shown(s, project)?.kind === "video");

/** The side panel without tab `id`. A picked tab closed hands the pick to its neighbour. */
function without(s: Surfaces, id: string): Partial<Surfaces> {
  const at = s.tabs.findIndex((t) => t.id === id);
  if (at < 0) return {};
  const tabs = s.tabs.filter((t) => t.id !== id);
  return { tabs, picked: s.picked === id ? (tabs[at] ?? tabs[at - 1])?.id : s.picked };
}

/** Opens `t` in the side panel, or picks it if it's open. Out of the dock if it's there: the dock shuts. */
export function openTab(s: Surfaces, t: Surface): Partial<Surfaces> {
  const there = s.tabs.some((x) => x.id === t.id);
  return {
    tabs: there ? s.tabs : [...s.tabs, t],
    picked: t.id,
    panel: true,
    ...(s.dock && s.docked.id === t.id && { dock: false }),
  };
}

export const closeTab = (s: Surfaces, id: string) => without(s, id);

/**
 * `project`'s side chats with none of `chats` left out: a deleted chat's tab
 * goes, and so does the dock's, which shuts.
 */
export function forget(s: Surfaces, project: string, chats: string[]): Partial<Surfaces> {
  const gone = (t: Surface) => t.kind === "chat" && t.project === project && !chats.includes(t.id);
  let out: Partial<Surfaces> = {};
  for (const t of s.tabs.filter(gone)) out = { ...out, ...without({ ...s, ...out }, t.id) };
  return gone(s.docked) ? { ...out, docked: surface("colour"), dock: false } : out;
}

/** Picks the side panel's `n`th tab from 0 in `project`, if there's one. */
export function pickNth(s: Surfaces, n: number, project?: string): Partial<Surfaces> {
  const t = visible(s, project)[n];
  return t ? { picked: t.id, panel: true } : {};
}

/** `t` at the end of the side panel's tabs, unless it's there. */
const withTab = (tabs: Surface[], t: Surface) =>
  tabs.some((x) => x.id === t.id) ? tabs : [...tabs, t];

/**
 * Shows `t` in the dock, opening it, and takes it out of the side panel.
 * What an open dock showed before goes to the side panel as a tab, not
 * picked, so a swap in the dock's menu never loses it.
 */
export function toDock(s: Surfaces, t: Surface): Partial<Surfaces> {
  const out = without(s, t.id);
  const swapped = s.dock && s.docked.id !== t.id;
  return {
    ...out,
    ...(swapped && { tabs: withTab(out.tabs ?? s.tabs, s.docked) }),
    docked: t,
    dock: true,
  };
}

/**
 * Opens or shuts the dock. Opened, what it shows leaves the side panel;
 * shut, it goes back there as the picked tab and the side panel shows, so
 * the player never leaves the screen with it. Opening the dock again takes
 * it out.
 */
export const toggleDock = (s: Surfaces): Partial<Surfaces> =>
  s.dock
    ? { dock: false, tabs: withTab(s.tabs, s.docked), picked: s.docked.id, panel: true }
    : toDock(s, s.docked);

const isSurface = (v: unknown): v is Surface => {
  const t = v as Surface;
  if (!t || typeof t !== "object" || !KINDS.includes(t.kind) || typeof t.id !== "string") {
    return false;
  }
  return t.kind === "chat" ? typeof t.project === "string" : t.id === t.kind;
};

/** The dock's thing for each of the old dock's tabs. Its Timeline is the Video tab's now. */
const OLD = { review: "review", timeline: "video", colour: "colour" } as const;

/**
 * Saved tabs, with anything not a tab dropped and each id once. Before
 * #663 there were none: the side panel held the video, its timeline and its
 * versions, and the dock one of three tabs (`tab`), so those become the
 * Video and Review tabs and what the dock shows.
 */
export function surfacesOf(
  saved: Record<string, unknown>,
): Pick<Surfaces, "tabs" | "picked" | "docked"> {
  // Own keys only: a saved "constructor" isn't a tab.
  const tab = typeof saved.tab === "string" && Object.hasOwn(OLD, saved.tab) ? saved.tab : "";
  const was = OLD[tab as keyof typeof OLD];
  const docked = isSurface(saved.docked) ? saved.docked : surface(was ?? "colour");
  const tabs = Array.isArray(saved.tabs)
    ? saved.tabs.filter((t, n, all) => isSurface(t) && all.findIndex((x) => x?.id === t.id) === n)
    : [surface("video"), surface("review")];
  const picked = typeof saved.picked === "string" ? saved.picked : tabs[0]?.id;
  const s = { tabs, picked, docked, dock: saved.dock === true, panel: true };
  // One place, whatever was saved: an open dock's thing isn't a tab too.
  return { tabs, picked, docked, ...(s.dock && without(s, docked.id)) };
}
