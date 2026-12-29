import { type Bar, GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { clipAt } from "./clip-at";
import type { Editor } from "./editor";
import { changed, gradeOp, same } from "./grade";
import { overlayOpen, typing } from "./keys";
import { whenAnswered } from "./use-change";

/**
 * Grades moved in the Colour tab and not saved yet (#661), per thread and
 * per clip of a video, kept in the tab's session storage as `drafts.ts`
 * keeps a message, so moving between clips or tabs, or a reload, keeps
 * them. Only what's away from the defaults is stored. A draft holds `g`,
 * the grade the controls show; `base`, the saved grade it was moved from;
 * and `sent`, the grade a save is carrying, with `by`, which save that was,
 * and `landed` once the server said yes to it. It's kept under its clip's id
 * and file name (`clipKey`), so a new clip given a deleted one's id doesn't
 * take it, and `away` while the video has no such clip (`follow`).
 * What the server saved then says what became of it (`settle`).
 */
export type Draft = {
  g: Partial<Grade>;
  base: Partial<Grade>;
  sent?: Partial<Grade>;
  by?: number;
  landed?: true;
  away?: true;
};
type Drafts = Record<string, Draft>;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "mockingbird:grade:";
const EMPTY: Drafts = {};
const NO_CLIPS: Bar[] = [];

export const session = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

export const full = (p: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...p });
/** A clip of a video, from the file named `file`: two videos can each have a clip c1. */
export const clipKey = (video: string, clip: string, file: string) => `${video}\n${clip}\n${file}`;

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

/** Drops a deleted thread's drafts: there's nothing left to save them to. */
export function dropGrades(thread: string, store: Store | undefined = session()) {
  cache.set(thread, EMPTY);
  try {
    store?.removeItem(KEY + thread);
  } catch {
    // As above.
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

/**
 * Save `by` landed: closing the page stops asking about what it carried, though the drafts
 * stay until the video is fetched again, so the open tab doesn't flash the old grade.
 */
export function land(thread: string, by: number, store: Store | undefined = session()) {
  for (const [k, d] of Object.entries(draftsOf(thread, store)))
    if (d.sent && d.by === by) setDraft(thread, k, { ...d, landed: true }, store);
}

/**
 * Marks which of `video`'s drafts have no clip to show on: deleted, or its id now on another
 * file. They're hidden and not asked about, but kept, so an undo brings them back. A draft
 * from before file names were kept takes its clip's.
 */
export function follow(
  thread: string,
  video: string,
  clips: { id: string; label: string }[],
  store: Store | undefined = session(),
) {
  for (const [key, d] of Object.entries(draftsOf(thread, store))) {
    const [of, id, file] = key.split("\n");
    if (of !== video) continue;
    const clip = clips.find((c) => c.id === id);
    const here = !!clip && (file === undefined || clip.label === file);
    const to = here ? clipKey(video, clip.id, clip.label) : key;
    if (to === key && here === !d.away) continue;
    const { away: _, ...rest } = d;
    if (to !== key) setDraft(thread, key, undefined, store);
    setDraft(thread, to, here ? rest : { ...rest, away: true }, store);
  }
}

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

/** A draft to ask about before closing: not a hidden one, or one saved and unmoved since. */
const waiting = (d: Draft) => !(d.away || (d.landed && d.sent && same(full(d.g), full(d.sent))));

/**
 * Whether any grade in this page is unsaved, so closing it asks first:
 * also one kept from before a reload in a thread not opened since.
 */
export function anyDraft(
  store: (Pick<Storage, "length" | "key"> & Partial<Store>) | undefined = session(),
) {
  if ([...cache.values()].some((d) => Object.values(d).some(waiting))) return true;
  try {
    for (let i = 0; i < (store?.length ?? 0); i++) {
      const k = store?.key(i);
      if (!k?.startsWith(KEY) || cache.has(k.slice(KEY.length))) continue;
      try {
        const kept = JSON.parse(store?.getItem?.(k) as string) as Drafts;
        if (Object.values(kept).some(waiting)) return true;
      } catch {
        return true; // Can't be read, so it's asked about.
      }
    }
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
 * The grade of the clip under the playhead, `clip`: the draft over the saved grade. Moves
 * show at once and wait for `save`, which sends one hand edit with one
 * `grade` op per clip of the video with a draft: one version. A save that
 * lands takes a draft away only if nothing moved since (`settle`).
 */
export function useGrading(e: Editor | undefined) {
  const { hand, tl } = e ?? {};
  const thread = e?.thread.id ?? "";
  const clips = tl?.clips ?? NO_CLIPS;
  // No clip before the video has loaded, or on a video with none: nothing can be moved or saved.
  const clip = clipAt(clips, e?.time ?? 0);
  const { drafts, saved: savedTime } = useDrafts(thread);
  const saved = clip?.grade ?? GRADE_DEFAULTS;
  const keyOf = (c: Bar) => clipKey(tl?.name ?? "", c.id, c.label);
  const mine = clip && drafts[keyOf(clip)];
  // The same object until the draft or the saved grade changes: the player's view follows it.
  const g = useMemo(() => (mine ? full(mine.g) : saved), [mine, saved]);
  const off = !clip || !!e?.thread.running || !!e?.thread.waiting;
  const of = (c: Bar) => drafts[keyOf(c)];
  const unsaved = clips.filter((c) => of(c));
  const conflicts = hand?.busy
    ? []
    : unsaved.filter((c) => settle(of(c) as Draft, c.grade ?? GRADE_DEFAULTS) === "conflict");

  // What the server has now settles each draft: a save that landed takes it away, or moves it
  // on from what was saved when it moved since. Not while a save is out.
  useEffect(() => {
    if (!tl || hand?.busy) return;
    for (const c of tl.clips) {
      const k = clipKey(tl.name, c.id, c.label);
      const d = draftsOf(thread)[k];
      const s = d && settle(d, c.grade ?? GRADE_DEFAULTS);
      if (s === "clear") setDraft(thread, k, undefined);
      if (s === "rebase" && d?.sent) setDraft(thread, k, { g: d.g, base: d.sent });
    }
  }, [tl, hand?.busy, thread]);

  /** Sets clip `c`'s grade to `next`, read fresh so moves faster than a render all count. */
  const put = (c: Bar, next: (now: Grade) => Grade) => {
    const k = keyOf(c);
    const d = draftsOf(thread)[k];
    const was = c.grade ?? GRADE_DEFAULTS;
    setDraft(thread, k, moved(d, was, next(d ? full(d.g) : was)));
  };
  const live = (p: Partial<Grade>) => {
    if (clip && !off) put(clip, (now) => ({ ...now, ...p }));
  };
  const canSave = !!hand && !hand.off && unsaved.length > 0 && conflicts.length === 0;
  const save = () => {
    if (!canSave || !hand || !tl) return;
    const by = newSave();
    for (const c of unsaved) {
      const d = of(c) as Draft;
      const { landed: _, ...rest } = d;
      setDraft(thread, keyOf(c), { ...rest, sent: d.g, by });
    }
    // This save's own answer, kept even if Colour is closed before it comes (#675).
    whenAnswered(
      (ok) => {
        if (!ok) return unsend(thread, by);
        land(thread, by);
        markSaved(thread);
      },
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
      // Nor behind a dialog or a menu, which has the keyboard.
      if (ev.shiftKey || ev.altKey || ev.defaultPrevented || overlayOpen()) return;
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
    clip,
    g,
    saved,
    off,
    live,
    save,
    canSave,
    savedTime,
    /** The clips' numbers with a grade not saved, and their ids. */
    unsaved: unsaved.map((c) => clips.indexOf(c) + 1),
    unsavedIds: new Set(unsaved.map((c) => c.id)),
    conflicts: conflicts.map((c) => clips.indexOf(c) + 1),
    /** Back to what's saved, on every clip. */
    discard: () => {
      for (const c of unsaved) setDraft(thread, keyOf(c), undefined);
    },
    everyClip: () => {
      if (!off) for (const c of clips) put(c, () => g);
    },
    /** A clip with a draft changed under it (the agent, or going back to a version): keep the draft over it, or take the agent's. */
    resolve: (keepMine: boolean) => {
      for (const c of conflicts) {
        const k = keyOf(c);
        const d = of(c) as Draft;
        setDraft(
          thread,
          k,
          keepMine ? { g: d.g, base: changed(c.grade ?? GRADE_DEFAULTS) } : undefined,
        );
      }
    },
  };
}
