import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { overlayOpen, typing } from "./keys";
import { getPref, setPref } from "./prefs";

/** Sizes in px, except the review panel's, which is a share of the main area. */
export const SIDE = { initial: 288, min: 220, max: 480, rail: 48 };
export const REVIEW = { initial: 0.42, min: 360, max: 0.7 };
/** `colour` is the Colour tab's default: its Basic controls and clips need about 450 px to show whole. */
export const DOCK = { initial: 320, colour: 460, min: 180, max: 0.7 };
/**
 * The least the conversation keeps beside the video panel and above the dock (#570): the
 * edges' limits are set together, so neither can squeeze it, or its message box, to nothing.
 */
export const CONVERSATION = { width: 320, height: 240 };

/** The video panel's least and most widths in a main area `w` px wide. */
export function reviewBounds(w: number): [number, number] {
  const room = Math.max(0, w - CONVERSATION.width);
  const lo = Math.min(REVIEW.min, room);
  return [lo, Math.max(lo, Math.min(w * REVIEW.max, room))];
}

/** The same as the CSS width of the video panel's column, from its share of the area. */
export const reviewWidth = (share: number) =>
  `clamp(min(${REVIEW.min}px, max(0px, 100% - ${CONVERSATION.width}px)), ${share * 100}%, min(${REVIEW.max * 100}%, 100% - ${CONVERSATION.width}px))`;

/** The dock's least and most heights, in px, under a main area `h` px tall. */
export function dockBounds(h: number): [number, number] {
  const room = Math.max(0, h - CONVERSATION.height);
  const lo = Math.min(DOCK.min, room);
  return [lo, Math.max(lo, Math.min(innerHeight * DOCK.max, room))];
}

/** How far an arrow key moves a focused edge. */
export const STEP = 16;

export const TABS = ["review", "timeline", "colour"] as const;
export type Tab = (typeof TABS)[number];

export type Layout = {
  side: number;
  /** The sidebar is folded to a rail. */
  rail: boolean;
  review: number;
  /** The review panel shows ("Hide video" hides it). */
  panel: boolean;
  dock: boolean;
  tab: Tab;
  /** The height the dock was dragged to; none until it is, which each tab reads as its default. */
  dockHeight?: number;
};

export const INITIAL: Layout = {
  side: SIDE.initial,
  rail: false,
  review: REVIEW.initial,
  panel: true,
  dock: false,
  tab: "timeline",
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
    dock: typeof s.dock === "boolean" ? s.dock : INITIAL.dock,
    tab: TABS.includes(s.tab as Tab) ? (s.tab as Tab) : INITIAL.tab,
    dockHeight:
      s.dockHeight === undefined ? undefined : num(s.dockHeight, DOCK.min, 4000, DOCK.initial),
  };
}

/**
 * The saved layout. Each field is its own setting (`layout.side`), so a window saves only the
 * field it changed and can't write its old copy of another over a second window's. An earlier
 * version saved all of it as one `layout` object, which is read still, under the fields. That
 * object always held a dock height, 320 px when it was never dragged, so 320 there isn't a drag.
 */
export function savedLayout(get: (name: string) => unknown = getPref): Layout {
  const old = get("layout");
  const legacy = { ...(old && typeof old === "object" ? old : {}) } as Record<string, unknown>;
  if (legacy.dockHeight === DOCK.initial) delete legacy.dockHeight;
  const fields = Object.keys(INITIAL).map((k) => [k, get(`layout.${k}`)] as const);
  return layoutOf({
    ...legacy,
    ...Object.fromEntries(fields.filter(([, v]) => v !== undefined)),
  });
}

/** Saves what differs between two layouts, field by field. */
export function saveLayout(was: Layout, next: Layout): void {
  for (const k of Object.keys(next) as (keyof Layout)[]) {
    if (next[k] !== was[k]) setPref(`layout.${k}`, next[k]);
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
 * Cmd+B (Ctrl+B off a Mac) folds the list to a rail, Cmd+J opens the dock,
 * and Alt+1, 2 and 3 pick its tab. Below 1024 px the page has neither, so
 * the keys do nothing there, nor while a dialog or a menu is open. Alt+digit
 * also stays out of a field, where it types.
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
      else if (mod && letter === "j") setLayout((l) => ({ dock: !l.dock }));
      // Option+digit types a character on a Mac (# on a UK layout), so it's left alone in a field.
      else if (
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !typing(e.target) &&
        /^Digit[1-3]$/.test(e.code)
      ) {
        setLayout({ dock: true, tab: TABS[Number(e.code.slice(5)) - 1] });
      } else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [wide, setLayout]);
}

/**
 * The dock's height for its open tab. One height is kept for every tab, but
 * until the dock is dragged the Colour tab opens taller, so its controls
 * aren't cut off.
 */
export const dockHeightOf = (l: Layout) =>
  colourTall(l) ? `min(${DOCK.colour}px, 52vh)` : `${l.dockHeight ?? DOCK.initial}px`;

/**
 * The Colour tab is open and the dock was never dragged, so it takes its own height (at most
 * about half a short window). A drag to any height, 320 px too, is kept as it is (#558).
 */
export const colourTall = (l: Layout) => l.tab === "colour" && l.dockHeight === undefined;

/** The part of the review panel each dock tab shows instead, so nothing is on the page twice. */
export const DROPS = { review: "versions", timeline: "timeline", colour: undefined } as const;

/**
 * When `state` changes and the keyboard has been dropped on the page (the control that had it was
 * folded away with its panel), moves it to the control `find` gives, the one that undoes the change.
 * A change made while the keyboard is elsewhere leaves it there.
 */
export function useRefocus(state: unknown, find: () => HTMLElement | null) {
  const was = useRef(state);
  useLayoutEffect(() => {
    if (was.current === state) return;
    was.current = state;
    if (document.activeElement === document.body) find()?.focus();
  }, [state, find]);
}

/**
 * Marks `el` with `data-folding` for as long as it takes to fold or unfold
 * (the list to its rail, the dock shut, or the dock taking a tab's height),
 * whenever `state` changes, so only that eases. A drag, an arrow key or a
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
