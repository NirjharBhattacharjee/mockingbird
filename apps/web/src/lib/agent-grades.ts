import {
  type Bar,
  GRADE_DEFAULTS,
  type Grade,
  type State,
  type Thread,
  type Timeline,
} from "@mockingbird/wire";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Editor } from "./editor";
import { changed, same } from "./grade";
import { clipKey, full, session } from "./grade-draft";
import { fetches, type VideoState } from "./use-video";

/**
 * Which clips' grades the agent's last turn changed, and what they were before it. Kept per
 * thread in the tab's session storage, as `grade-draft.ts` keeps drafts, so a reload or a visit
 * to another thread keeps them. When a turn starts, every clip's saved grade is noted, and a
 * clip is changed while its grade differs from that. Once the turn is over and the video has
 * been fetched again, the agent's grade is noted too: a clip saved as anything else since, by a
 * person or by going back to a version, isn't the agent's any more. What can't be known, such as
 * a grade saved before the page first had the video, gets no mark: none is better than a wrong one.
 */
type Note = { before: Partial<Grade>; after?: Partial<Grade> };
type Notes = {
  /** The turn is running; ended, with its last grades still to be fetched; or settled. */
  turn: "running" | "ended" | "settled";
  /** The grades from before the turn are in `clips`. Without it they're still to come. */
  noted?: true;
  /** By `clipKey`, in every video: all clips until the turn is settled, then those it changed. */
  clips: Record<string, Note>;
};
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Cut = Pick<Timeline, "name"> & { clips: Bar[] };

export type AgentChange = {
  clip: Bar;
  /** Its number in the cut, from 1. */
  n: number;
  before: Grade;
};

const KEY = "mockingbird:agent-grades:";
const NONE: Notes = { turn: "settled", clips: {} };

const cache = new Map<string, Notes>();
const heard = new Set<() => void>();
const tell = () => {
  for (const fn of heard) fn();
};

/** The thread's notes. The same object until they change. */
function notesOf(thread: string, store: Store | undefined): Notes {
  let n = cache.get(thread);
  if (!n) {
    try {
      n = JSON.parse(store?.getItem(KEY + thread) ?? "null") as Notes | undefined;
    } catch {
      // Can't be read: as if there were none.
    }
    n = n?.clips ? n : NONE;
    cache.set(thread, n);
  }
  return n;
}

function setNotes(thread: string, n: Notes, store: Store | undefined) {
  const none = n.turn === "settled" && !Object.keys(n.clips).length;
  cache.set(thread, none ? NONE : n);
  try {
    if (none) store?.removeItem(KEY + thread);
    else store?.setItem(KEY + thread, JSON.stringify(n));
  } catch {
    // Full or switched off: the notes live as long as the page does.
  }
  tell();
}

/** Two grades of one colour: `fitted` only says who made it. */
const alike = (a: Grade, b: Grade) => same({ ...a, fitted: b.fitted }, b);
const gradeOf = (c: Bar) => c.grade ?? GRADE_DEFAULTS;
const keyed = (cuts: Cut[]) =>
  cuts.flatMap((t) => t.clips.map((c) => [clipKey(t.name, c.id, c.label), gradeOf(c)] as const));

/** Whether the thread's agent is working: a turn that starts lets go of the last one's marks. */
export function turn(
  thread: string,
  working: boolean,
  store: Store | undefined = session(),
): Notes["turn"] {
  const n = notesOf(thread, store);
  if (working && n.turn !== "running") setNotes(thread, { turn: "running", clips: {} }, store);
  if (!working && n.turn === "running") setNotes(thread, { ...n, turn: "ended" }, store);
  return notesOf(thread, store).turn;
}

/**
 * The thread's video, just fetched: the grades from before a turn that has none yet, or, with
 * the turn settled, what takes the mark off a clip that's no longer as the agent left it.
 */
export function fetched(thread: string, cuts: Cut[], store: Store | undefined = session()) {
  const n = notesOf(thread, store);
  if (n.turn === "running" && !n.noted) {
    const clips = Object.fromEntries(keyed(cuts).map(([k, g]) => [k, { before: changed(g) }]));
    setNotes(thread, { ...n, noted: true, clips }, store);
  }
  if (n.turn !== "settled") return;
  const left = { ...n.clips };
  for (const [k, g] of keyed(cuts)) {
    const after = left[k]?.after;
    if (after && !alike(full(after), g)) delete left[k];
  }
  if (Object.keys(left).length < Object.keys(n.clips).length)
    setNotes(thread, { ...n, clips: left }, store);
}

/** The turn is settled, and `cuts` is how it left the video: only the clips it changed stay noted. */
export function finish(thread: string, cuts: Cut[], store: Store | undefined = session()) {
  const n = notesOf(thread, store);
  if (n.turn !== "ended") return;
  const clips: Notes["clips"] = {};
  for (const [k, g] of keyed(cuts)) {
    const before = n.clips[k]?.before;
    if (before && !alike(full(before), g)) clips[k] = { before, after: changed(g) };
  }
  setNotes(thread, { turn: "settled", clips }, store);
}

/** What this page has seen of the open thread's turn. */
export type Watch = {
  /** It was working while the thread was open here. */
  working?: true;
  /** How many fetches had begun when the page heard it end, until it's settled. */
  at?: number;
  /** The video has been asked for again since. */
  asked?: true;
  /** The next turn started before that: the last one's saves are only in a fetch after this many. */
  after?: number;
};

/**
 * What the open thread is now, after each change to it. The video on screen when a turn ends may
 * be from before the agent's last save, and so may an answer on its way, so only a fetch that
 * began after the end settles the turn; `reload` asks for one now and drops the older answer.
 * A change by hand made sooner than that (`busy`) would be in that fetch too, and pass for the
 * agent's: the turn is settled with the video that change was made on instead.
 */
export function see(
  thread: string,
  now: { working: boolean; busy: boolean; state: VideoState },
  watch: Watch,
  store: Store | undefined = session(),
  begun = fetches(),
) {
  const { video, stale, error, asked = 0, reload } = now.state;
  // One from the last visit, or from before a fetch that failed, may not be what's saved.
  const fresh = !stale && !error ? video : undefined;
  const was = notesOf(thread, store).turn;
  const at = turn(thread, now.working, store);
  if (at === "running") {
    if (was === "ended") watch.after = watch.at ?? begun;
    if (watch.after !== undefined && asked > watch.after) watch.after = undefined;
    watch.working = true;
    watch.at = watch.asked = undefined;
    // A change by hand, or the last turn's, that isn't in the video yet would pass for this one's.
    if (fresh && !now.busy && watch.after === undefined) fetched(thread, fresh.timelines, store);
    return;
  }
  if (at === "settled") {
    if (fresh) fetched(thread, fresh.timelines, store);
    return;
  }
  watch.at ??= begun;
  // Not here yet, or not since a failed fetch: one is on its way, or comes with the next change.
  if (!fresh) return;
  const last = asked > watch.at;
  if (last || now.busy) {
    finish(thread, fresh.timelines, store);
    if (last && watch.working) {
      endings.set(thread, endedOf(thread) + 1);
      tell();
    }
    watch.working = watch.at = watch.asked = undefined;
  } else if (!watch.asked) {
    watch.asked = true;
    reload();
  }
}

/** How many turns seen working on this page have ended and been settled, by thread. */
const endings = new Map<string, number>();
export const endedOf = (thread: string) => endings.get(thread) ?? 0;

/** The clips of `cut` the agent changed, in its order: live while it works, then those still as it left them. */
export function changesIn(
  thread: string,
  cut: Cut | undefined,
  store: Store | undefined = session(),
): AgentChange[] {
  const n = notesOf(thread, store);
  return (cut?.clips ?? []).flatMap((clip, i) => {
    const note = cut && n.clips[clipKey(cut.name, clip.id, clip.label)];
    if (!note) return [];
    const before = full(note.before);
    const g = gradeOf(clip);
    const its = note.after ? alike(full(note.after), g) : !alike(before, g);
    return its ? [{ clip, n: i + 1, before }] : [];
  });
}

/**
 * Lets go of the marks in `cut`, the video open, for good. While the turn isn't settled, as when
 * it waits on a question, what the agent changes from here on is marked again.
 */
export function dismiss(
  thread: string,
  cut: Cut | undefined,
  store: Store | undefined = session(),
) {
  const n = notesOf(thread, store);
  const clips = { ...n.clips };
  for (const [k, g] of keyed(cut ? [cut] : [])) {
    if (!clips[k]) continue;
    if (n.turn === "settled") delete clips[k];
    else clips[k] = { before: changed(g) };
  }
  setNotes(thread, { ...n, clips }, store);
}

/** Drops a deleted thread's notes. */
export function dropAgentGrades(thread: string, store: Store | undefined = session()) {
  setNotes(thread, NONE, store);
}

/**
 * Hears a turn that starts or ends in a thread that isn't `open`, with none open too, so it's not
 * taken for the one noted when that thread was last open.
 */
export function useOtherTurns(projects: State["projects"], open: string | undefined) {
  useEffect(() => {
    for (const p of projects)
      for (const t of p.threads) if (t.id !== open) turn(t.id, t.running || t.waiting);
  }, [projects, open]);
}

/** Follows the agent's turns in `thread`, the open one, with Colour shut too. */
export function useAgentTurns(thread: Thread, state: VideoState, busy: boolean) {
  const watch = useRef<Watch>({});
  const working = thread.running || thread.waiting;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rest of `state` (a draft's progress) says nothing about grades.
  useEffect(() => {
    see(thread.id, { working, busy, state }, watch.current);
  }, [thread.id, working, busy, state.video, state.stale, state.error]);
}

const subscribe = (fn: () => void) => {
  heard.add(fn);
  return () => void heard.delete(fn);
};

/** The clips of the video open whose grade the agent's last turn changed, in the cut's order. Live while it works. */
export function useAgentChanges(e: Editor | undefined): {
  changes: AgentChange[];
  /** Lets go of the marks of the video open. */
  dismiss: () => void;
  /** Goes up by one when a turn seen working on this page has ended and its last grades are in. */
  ended: number;
} {
  const thread = e?.thread.id ?? "";
  const tl = e?.tl;
  const notes = useSyncExternalStore(subscribe, () => notesOf(thread, session()));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changesIn` reads `notes` itself.
  const changes = useMemo(() => changesIn(thread, tl), [thread, tl, notes]);
  const ended = useSyncExternalStore(subscribe, () => endedOf(thread));
  return { changes, dismiss: useCallback(() => dismiss(thread, tl), [thread, tl]), ended };
}
