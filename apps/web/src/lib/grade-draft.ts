import { type Bar, GRADE_DEFAULTS, type Grade, type Timeline } from "@mockingbird/wire";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { Editor } from "./editor";
import { changed, gradeOp, same } from "./grade";
import { typing } from "./keys";
import { whenAnswered } from "./use-change";

/**
 * Grades moved in the Colour tab and not saved yet (#661), per thread and
 * per clip of a video, kept in the tab's session storage as `drafts.ts`
 * keeps a message, so moving between clips or tabs, or a reload, keeps
 * them. Only what's away from the defaults is stored. A draft holds `g`,
 * the grade the controls show; `base`, the saved grade it was moved from;
 * and `sent`, the grade a save is carrying, with `by`, which save that was.
 * What the server saved then says what became of it (`settle`).
 */
export type Draft = {
  g: Partial<Grade>;
  base: Partial<Grade>;
  sent?: Partial<Grade>;
  by?: number;
};
type Drafts = Record<string, Draft>;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "mockingbird:grade:";
const VIEW = "mockingbird:colour-view";
const EMPTY: Drafts = {};

const session = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

export const full = (p: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...p });
/** A clip of a video: two videos can each have a clip c1. */
export const clipKey = (video: string, clip: string) => `${video}\n${clip}`;

const cache = new Map<string, Drafts>();
const heard = new Set<() => void>();
const savedAt = new Map<string, number>();
const tell = () => {
  for (const fn of heard) fn();
};

/** The thread's drafts, by `clipKey`. The same object until one changes. */
export function draftsOf(thread: string, store: Store | undefined = session()): Drafts {
  let d = cache.get(thread);
  if (!d) {
    try {
      d = JSON.parse(store?.getItem(KEY + thread) ?? "{}") as Drafts;
    } catch {
      d = {};
    }
    if (!Object.keys(d).length) d = EMPTY;
    cache.set(thread, d);
  }
  return d;
}

/** Sets one clip's draft, or takes it away with `undefined`. */
export function setDraft(
  thread: string,
  key: string,
  d: Draft | undefined,
  store: Store | undefined = session(),
) {
  const next = { ...draftsOf(thread, store) };
  if (d) next[key] = d;
  else delete next[key];
  cache.set(thread, Object.keys(next).length ? next : EMPTY);
  try {
    if (Object.keys(next).length) store?.setItem(KEY + thread, JSON.stringify(next));
    else store?.removeItem(KEY + thread);
  } catch {
    // Full or switched off: the drafts live as long as the page does.
  }
  tell();
}

/**
 * The grade the controls move to `g` from the saved one: a draft, or none
 * when it's back at what's saved. A draft with a save out stays even then:
 * that save will land as something else, and `settle` moves the draft back
 * on top of it.
 */
export function moved(old: Draft | undefined, saved: Grade, g: Grade): Draft | undefined {
  if (same(g, saved) && !old?.sent) return undefined;
  return { ...old, g: changed(g), base: old?.base ?? changed(saved) };
}

/**
 * What a draft becomes once the server's grade for its clip is `saved`:
 * - `clear`: it's saved, so the draft goes;
 * - `keep`: nothing has changed under it;
 * - `rebase`: a save of it landed and it moved on since, so it stays, moved
 *   from what that save wrote. This is what stops a landing save dropping
 *   a change still waiting;
 * - `conflict`: something else (the agent) changed the clip under it.
 */
export function settle(d: Draft, saved: Grade): "clear" | "keep" | "rebase" | "conflict" {
  if (same(full(d.g), saved)) return "clear";
  if (same(full(d.base), saved)) return "keep";
  if (d.sent && same(full(d.sent), saved)) return "rebase";
  return "conflict";
}

/** Starts at the time, so a number kept in a tab's storage from before a reload isn't a new save's. */
let saves = Date.now();
export const newSave = () => ++saves;

/**
 * Save `by` was refused: the drafts it carried no longer wait on it, so a later change by the
 * agent is a conflict. A draft a newer save has since taken keeps waiting on that one.
 */
export function unsend(thread: string, by: number, store: Store | undefined = session()) {
  for (const [k, d] of Object.entries(draftsOf(thread, store)))
    if (d.sent && d.by === by) setDraft(thread, k, { g: d.g, base: d.base }, store);
}

/** The keys of `video`'s drafts whose clip isn't in it any more, deleted by the person or the agent. */
export const gone = (drafts: Drafts, video: string, clips: string[]) =>
  Object.keys(drafts).filter(
    (k) => k.startsWith(clipKey(video, "")) && !clips.includes(k.slice(video.length + 1)),
  );

/** When the thread's last save landed, while the page is open. */
export const lastSaved = (thread: string) => savedAt.get(thread);
export function markSaved(thread: string, at = Date.now()) {
  savedAt.set(thread, at);
  tell();
}

const subscribe = (fn: () => void) => {
  heard.add(fn);
  return () => void heard.delete(fn);
};

/** The thread's drafts and last save, drawn again when either changes. */
export function useDrafts(thread: string) {
  const drafts = useSyncExternalStore(subscribe, () => draftsOf(thread));
  const saved = useSyncExternalStore(subscribe, () => lastSaved(thread));
  return { drafts, saved };
}

/** The Colour page used last, so the tab opens on it again. */
export function storedView(store: Store | undefined = session()): string | undefined {
  try {
    return store?.getItem(VIEW) ?? undefined;
  } catch {
    return undefined;
  }
}
export function storeView(view: string, store: Store | undefined = session()) {
  try {
    store?.setItem(VIEW, view);
  } catch {
    // As above.
  }
}

/**
 * Whether any grade in this page is unsaved, so closing it asks first:
 * also one kept from before a reload in a thread not opened since.
 */
export function anyDraft(store: Pick<Storage, "length" | "key"> | undefined = session()) {
  if ([...cache.values()].some((d) => d !== EMPTY)) return true;
  try {
    for (let i = 0; i < (store?.length ?? 0); i++) if (store?.key(i)?.startsWith(KEY)) return true;
  } catch {
    // As above.
  }
  return false;
}
if (typeof addEventListener === "function") {
  addEventListener("beforeunload", (e) => {
    if (anyDraft()) e.preventDefault();
  });
}

/**
 * The Colour tab's grade of `clip`: the draft over the saved grade. Moves
 * show at once and wait for `save`, which sends one hand edit with one
 * `grade` op per clip of the video with a draft: one version. A save that
 * lands takes a draft away only if nothing moved since (`settle`).
 */
export function useGrading(e: Editor, tl: Timeline, clip: Bar) {
  const { hand, thread } = e;
  const { drafts, saved: savedTime } = useDrafts(thread.id);
  const saved = clip.grade ?? GRADE_DEFAULTS;
  const key = clipKey(tl.name, clip.id);
  const mine = drafts[key];
  // The same object until the draft or the saved grade changes: the player's view follows it.
  const g = useMemo(() => (mine ? full(mine.g) : saved), [mine, saved]);
  const off = thread.running || thread.waiting;
  const of = (c: Bar) => drafts[clipKey(tl.name, c.id)];
  const unsaved = tl.clips.filter((c) => of(c));
  const conflicts = hand.busy
    ? []
    : unsaved.filter((c) => settle(of(c) as Draft, c.grade ?? GRADE_DEFAULTS) === "conflict");

  // What the server has now settles each draft: a save that landed takes it away, or moves it
  // on from what was saved when it moved since. Not while a save is out.
  useEffect(() => {
    if (hand.busy) return;
    // A deleted clip's draft can't be seen or discarded, and would keep closing the page asking.
    for (const k of gone(
      draftsOf(thread.id),
      tl.name,
      tl.clips.map((c) => c.id),
    ))
      setDraft(thread.id, k, undefined);
    for (const c of tl.clips) {
      const k = clipKey(tl.name, c.id);
      const d = draftsOf(thread.id)[k];
      const s = d && settle(d, c.grade ?? GRADE_DEFAULTS);
      if (s === "clear") setDraft(thread.id, k, undefined);
      if (s === "rebase" && d?.sent) setDraft(thread.id, k, { g: d.g, base: d.sent });
    }
  }, [tl, hand.busy, thread.id]);

  /** Sets clip `c`'s grade to `next`, read fresh so moves faster than a render all count. */
  const put = (c: Bar, next: (now: Grade) => Grade) => {
    const k = clipKey(tl.name, c.id);
    const d = draftsOf(thread.id)[k];
    const was = c.grade ?? GRADE_DEFAULTS;
    setDraft(thread.id, k, moved(d, was, next(d ? full(d.g) : was)));
  };
  const live = (p: Partial<Grade>) => {
    if (!off) put(clip, (now) => ({ ...now, ...p }));
  };
  const canSave = !hand.off && unsaved.length > 0 && conflicts.length === 0;
  const save = () => {
    if (!canSave) return;
    const by = newSave();
    for (const c of unsaved) {
      const d = of(c) as Draft;
      setDraft(thread.id, clipKey(tl.name, c.id), { ...d, sent: d.g, by });
    }
    // This save's own answer, kept even if Colour is closed before it comes (#675).
    const id = thread.id;
    whenAnswered(
      (ok) => (ok ? markSaved(id) : unsend(id, by)),
      () =>
        hand.edit(
          tl.name,
          unsaved.map((c) => gradeOp(c.id, full((of(c) as Draft).g))),
        ),
    );
  };
  const last = useRef(save);
  last.current = save;
  useEffect(() => {
    const down = (ev: KeyboardEvent) => {
      if (ev.key.toLowerCase() !== "s" || !(ev.metaKey || ev.ctrlKey)) return;
      // Not while typing outside Colour (the chat), not a key already taken, and not Shift or Alt with it.
      const field = typing(ev.target) ? (ev.target as HTMLElement) : undefined;
      if (ev.shiftKey || ev.altKey || ev.defaultPrevented) return;
      if (field && !field.closest("[data-colour]")) return;
      ev.preventDefault();
      // Leaving a number or a curve keeps what's typed in it, drawn before the save reads it (#956).
      if (field) flushSync(() => field.blur());
      last.current();
    };
    addEventListener("keydown", down);
    return () => removeEventListener("keydown", down);
  }, []);

  return {
    g,
    saved,
    off,
    live,
    save,
    canSave,
    savedTime,
    /** The clips' numbers with a grade not saved, and their ids. */
    unsaved: unsaved.map((c) => tl.clips.indexOf(c) + 1),
    unsavedIds: new Set(unsaved.map((c) => c.id)),
    conflicts: conflicts.map((c) => tl.clips.indexOf(c) + 1),
    /** Back to what's saved, on every clip. */
    discard: () => {
      for (const c of unsaved) setDraft(thread.id, clipKey(tl.name, c.id), undefined);
    },
    everyClip: () => {
      if (!off) for (const c of tl.clips) put(c, () => g);
    },
    /** A clip with a draft changed under it (the agent, or going back to a version): keep the draft over it, or take the agent's. */
    resolve: (keepMine: boolean) => {
      for (const c of conflicts) {
        const k = clipKey(tl.name, c.id);
        const d = of(c) as Draft;
        setDraft(
          thread.id,
          k,
          keepMine ? { g: d.g, base: changed(c.grade ?? GRADE_DEFAULTS) } : undefined,
        );
      }
    },
  };
}
