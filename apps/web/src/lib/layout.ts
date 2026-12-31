import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { overlayOpen } from "./keys";
import { getPref, setPref } from "./prefs";
import { chatsOver, KINDS, type Kind, type Surfaces, surfacesOf, toggleDock } from "./surfaces";

/** Sizes in px, except the review panel's, which is a share of the main area. */
export const SIDE = { initial: 288, min: 220, max: 480, rail: 48 };
export const REVIEW = { initial: 0.42, min: 360, max: 0.7 };
/** `initial` holds every track with one row of sounds and the line under them, or a grading page, with nothing to scroll. */
export const DOCK = { initial: 388, min: 180, max: 0.7 };
/**
 * The least the conversation keeps beside the video panel and above the dock (#570): the
 * edges' limits are set together, so neither can squeeze it, or its message box, to nothing.
 */
export const CONVERSATION = { width: 320, height: 240 };
/** The conversation's header, over it alone: the side panel's row of tabs sits beside it. */
export const HEADER = 56;

/** The video panel's least and most widths in a main area `w` px wide. */
export function reviewBounds(w: number): [number, number] {
  const room = Math.max(0, w - CONVERSATION.width);
  const lo = Math.min(REVIEW.min, room);
  return [lo, Math.max(lo, Math.min(w * REVIEW.max, room))];
}

/** The same as the CSS width of the video panel's column, from its share of the area. */
export const reviewWidth = (share: number) =>
  `clamp(min(${REVIEW.min}px, max(0px, 100% - ${CONVERSATION.width}px)), ${share * 100}%, min(${REVIEW.max * 100}%, 100% - ${CONVERSATION.width}px))`;

/** The dock's least and most heights, in px, under a main area `h` px tall, the header in it. */
export function dockBounds(h: number): [number, number] {
  const room = Math.max(0, h - HEADER - CONVERSATION.height);
  const lo = Math.min(DOCK.min, room);
  return [lo, Math.max(lo, Math.min(innerHeight * DOCK.max, room))];
}

/** How far an arrow key moves a focused edge. */
export const STEP = 16;

/** The side panel's tabs and what the dock shows are in `lib/surfaces.ts`. */
export type Layout = Surfaces & {
  side: number;
  /** The sidebar is folded to a rail. */
  rail: boolean;
  /** The side panel's width, as a share of the main area. */
  review: number;
  /** The side panel fills the window, in the conversation's place. */
  big: boolean;
  /** The height the dock was dragged to; none until it is. */
  dockHeight?: number;
};

export const INITIAL: Layout = {
  side: SIDE.initial,
  rail: false,
  review: REVIEW.initial,
  panel: true,
  big: false,
  dock: true,
  picked: "video",
  chats: {},
  docked: "timeline",
  dockHeight: undefined,
};

export const clamp = (n: number, lo: number, hi: number) =>
  Math.min(Math.max(n, lo), Math.max(lo, hi));

const num = (v: unknown, lo: number, hi: number, or: number) =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : or;

/** A saved layout, with anything missing, mistyped or out of range put back to its default. */
export function layoutOf(saved: unknown): Layout {
  const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  return {
    side: num(s.side, SIDE.min, SIDE.max, INITIAL.side),
    rail: typeof s.rail === "boolean" ? s.rail : INITIAL.rail,
    review: num(s.review, 0.05, REVIEW.max, INITIAL.review),
    panel: typeof s.panel === "boolean" ? s.panel : INITIAL.panel,
    big: typeof s.big === "boolean" ? s.big : INITIAL.big,
    dock: typeof s.dock === "boolean" ? s.dock : INITIAL.dock,
    ...surfacesOf(s),
    dockHeight:
      s.dockHeight === undefined ? undefined : num(s.dockHeight, DOCK.min, 4000, DOCK.initial),
  };
}

/**
 * The saved layout. Each field is its own setting (`layout.side`), so a window saves only the
 * field it changed and can't write its old copy of another over a second window's. An earlier
 * version saved all of it as one `layout` object, which is read still, under the fields. That
 * object always held a dock height, 320 px when it was never dragged, so 320 there isn't a drag.
 * `tabs` and `tab` are older pages' and only read: `surfacesOf` says what they were.
 */
export function savedLayout(get: (name: string) => unknown = getPref): Layout {
  const old = get("layout");
  const legacy = { ...(old && typeof old === "object" ? old : {}) } as Record<string, unknown>;
  if (legacy.dockHeight === 320) delete legacy.dockHeight;
  const fields = [...Object.keys(INITIAL), "tabs", "tab"].map(
    (k) => [k, get(`layout.${k}`)] as const,
  );
  return layoutOf({
    ...legacy,
    ...Object.fromEntries(fields.filter(([, v]) => v !== undefined)),
  });
}

/** Whether the tab, the side chat or the dock was saved by a page from before the four tabs. */
const older = () =>
  typeof getPref("layout.docked") === "object" ||
  (getPref("layout.tabs") !== undefined && !KINDS.includes(getPref("layout.picked") as Kind));

/**
 * Saves what differs between two layouts, field by field. The first save after an older page's
 * takes its tab, side chat and dock along in the shape they have now: read again next time,
 * they'd win over what's picked since. Its own list, `tabs`, stays as it is.
 */
export function saveLayout(was: Layout, next: Layout): void {
  const changed = (Object.keys(next) as (keyof Layout)[]).filter((k) => next[k] !== was[k]);
  if (!changed.length) return;
  const all = older();
  for (const k of new Set([...changed, ...(all ? (["picked", "chats", "docked"] as const) : [])])) {
    const chats =
      k === "chats" && chatsOver(getPref("layout.chats"), next.chats, all ? {} : was.chats);
    setPref(`layout.${k}`, chats || next[k]);
  }
}

/** The page's panel sizes and what's open, kept between visits. */
export function useLayout() {
  const [layout, setLayout] = useState(savedLayout);
  const set = useCallback((to: Partial<Layout> | ((l: Layout) => Partial<Layout>)) => {
    setLayout((l) => {
      const next = { ...l, ...(typeof to === "function" ? to(l) : to) };
      saveLayout(l, next);
      return next;
    });
  }, []);
  return [layout, set] as const;
}
export type SetLayout = ReturnType<typeof useLayout>[1];

const WIDE = "(min-width: 64rem)";
const watchWide = (changed: () => void) => {
  const m = matchMedia(WIDE);
  m.addEventListener("change", changed);
  return () => m.removeEventListener("change", changed);
};

/** At 1024 px and wider the panels can be resized, folded and docked. Narrower, the page is as it was. */
export function useWide(): boolean {
  return useSyncExternalStore(watchWide, () => matchMedia(WIDE).matches);
}

/**
 * Cmd+B (Ctrl+B off a Mac) folds the list to a rail and Cmd+J opens or shuts
 * the dock. Below 1024 px the page has neither, so the keys do nothing
 * there, nor while a dialog or a menu is open. Alt+1 to 4, which pick a side
 * panel tab, are the side panel's (`components/shell/side-panel.tsx`).
 */
export function useLayoutKeys(wide: boolean, setLayout: SetLayout) {
  useEffect(() => {
    if (!wide) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
    const key = (e: KeyboardEvent) => {
      // A dialog or a menu has the keyboard until it's closed.
      if (overlayOpen()) return;
      const mod = (mac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey;
      const letter = e.key.toLowerCase();
      if (mod && letter === "b") setLayout((l) => ({ rail: !l.rail }));
      else if (mod && letter === "j") setLayout(toggleDock);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [wide, setLayout]);
}

/**
 * When `state` changes and the keyboard has been dropped on the page (the control that had it was
 * folded away with its panel), moves it to the control `find` gives, the one that undoes the change.
 * A change made while the keyboard is elsewhere, or nowhere, leaves it there. With `within`, elsewhere
 * is anywhere outside that element: something else may go in the same change.
 */
export function useRefocus(
  state: unknown,
  find: () => HTMLElement | null,
  within?: RefObject<HTMLElement | null>,
) {
  const was = useRef(state);
  // Read as the change is drawn, before what had the keyboard is taken off the page.
  const had = useRef(false);
  if (was.current !== state) {
    const at = document.activeElement;
    had.current = within ? !!within.current?.contains(at) : at !== document.body;
  }
  useLayoutEffect(() => {
    if (was.current === state) return;
    was.current = state;
    if (had.current && document.activeElement === document.body) find()?.focus();
  }, [state, find]);
}

/** Moves the keyboard to a side panel tab, after a menu or the list shutting has moved it back. */
export const focusTab = (k: Kind) =>
  requestAnimationFrame(() => setTimeout(() => document.getElementById(`side-tab-${k}`)?.focus()));

/**
 * Marks `el` with `data-folding` for as long as it takes to fold or unfold
 * (the list to its rail, or the dock shut), whenever `state` changes, so only that eases. A drag, an arrow key or a
 * reset moves an edge at once.
 */
export function useFolding(el: RefObject<HTMLElement | null>, state: unknown) {
  const was = useRef(state);
  useLayoutEffect(() => {
    const node = el.current;
    if (was.current === state || !node) return;
    was.current = state;
    node.dataset.folding = "";
    const ms = Number.parseFloat(getComputedStyle(node).getPropertyValue("--dur-3")) || 0;
    const done = setTimeout(() => delete node.dataset.folding, ms + 50);
    return () => clearTimeout(done);
  }, [el, state]);
}
