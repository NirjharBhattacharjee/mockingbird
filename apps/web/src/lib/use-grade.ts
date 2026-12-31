import { type ColourInfo, fine, type Grade, type Matched, type Thread } from "@mockingbird/wire";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useWorkspace } from "@/lib/context";
import { unlessFolder } from "@/lib/library";
import { changed, colour, isGone, noPicture, stills } from "./grade";

/** What a held button shows in place of the graded still: the frame as shot, or as it was before the agent. */
export type Held = "shot" | "agent";

/**
 * What the colour tab puts in the player: the engine's graded still while
 * the tab is open, the frame as shot while compare is held, and `at`, the
 * timeline's moment they're of. `agent` is the clip as it was before the agent
 * changed its grade, with its own moment. The player shows `before` or `agent` over
 * `graded` as `compare` says, and the video when neither is set or it's playing.
 * `plain` when the clip has no grade. `playing` and `rate` (its speed
 * menu) are the player's side: the tab holds its moment while it plays. `grade` is the tab's grade, unsaved
 * moves included, which the live view plays (components/colour/live.ts).
 */
export type Shown = {
  graded?: string;
  grade?: Grade;
  before?: string;
  agent?: { src: string; at: number };
  compare?: Held;
  at?: number;
  plain?: boolean;
  playing?: boolean;
  rate?: number;
};

let shown: Shown = {};
const heard = new Set<() => void>();

export const viewer = {
  get: () => shown,
  set(next: Partial<Shown>) {
    shown = { ...shown, ...next };
    for (const fn of heard) fn();
  },
  clear() {
    shown = { playing: shown.playing, rate: shown.rate };
    for (const fn of heard) fn();
  },
  subscribe(fn: () => void) {
    heard.add(fn);
    return () => void heard.delete(fn);
  },
};

/** The player's side of the colour tab. */
export const useViewer = () => useSyncExternalStore(viewer.subscribe, viewer.get, viewer.get);

/** Whether the video plays: only that, so a grade being moved draws nothing that asks for it. */
export const usePlaying = () =>
  useSyncExternalStore(viewer.subscribe, () => !!viewer.get().playing);

/** How long a grade holds still before it's taken as settled, in ms: longer than a held arrow key's repeat. */
const SETTLE = 250;

/** Whether the grade `key` names is being moved through: from a second change within `SETTLE` until it holds that long. */
export function useMoving(key: string): boolean {
  const [s, set] = useState({ key, at: 0, moving: false });
  if (s.key !== key) {
    const at = performance.now();
    set({ key, at, moving: at - s.at < SETTLE });
  }
  useEffect(() => {
    if (!s.moving) return;
    const t = setTimeout(() => set((v) => ({ ...v, moving: false })), SETTLE);
    return () => clearTimeout(t);
  }, [s]);
  return s.moving;
}

/**
 * How many times the LUT `lut` names was replaced by another while it was shown (#1224): its
 * colours are asked for again. `luts` is `Timeline.luts`. One picked and not saved yet has no mark
 * there, and its first mark isn't a change; one gone meanwhile is `lutsGone`'s.
 */
export function useReplaced(lut: string | undefined, luts?: Record<string, string>): number {
  const mark = lut && luts?.[lut];
  const [s, set] = useState({ lut, mark, times: 0 });
  if (s.lut === lut && s.mark === mark) return s.times;
  const times = s.times + (s.lut === lut && s.mark && mark ? 1 : 0);
  set({ lut, mark, times });
  return times;
}

/**
 * The graded still of `still` for `g`, asked of the engine one request at a
 * time. A grade that moves on while one is out waits, and only the newest
 * waiting goes next, so the picture never steps back to an older grade. A
 * failure keeps the last good picture and says so in `error`, and `missing`
 * when it's that the clip has no picture at all. A new `clip`
 * takes the last one's picture down at once, so it's never shown as this one.
 * `shot` is the frame as shot that the picture was made from and `at` its moment, both as they
 * were when it was asked for: the playhead may have moved on since. A picture clip has one still
 * for every moment, so that one is always of the playhead's. `gone` when the clip's file can't be
 * found, as `error` says, and `onGone` is told. While the last ask failed a new `video` asks
 * again: the file may be back (#909), or the grade's LUT (#1191). So it does when the LUT is
 * gone (`lutGone`) from under the picture on screen, which says so in `error`. `replaced` is
 * `useReplaced`'s.
 */
export function usePreview(
  still: string | undefined,
  at: number,
  g: Grade,
  clip?: string,
  video?: unknown,
  onGone?: () => void,
  lutGone?: boolean,
  replaced = 0,
) {
  const [got, setGot] = useState<{ src: string; shot: string; at: number }>();
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState(false);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const out = useRef(false);
  const next = useRef<{
    still: string;
    at: number;
    key: string;
    grade: Partial<Grade>;
    clip?: string;
    moving: boolean;
  }>(undefined);
  const clipNow = useRef(clip);
  clipNow.current = clip;
  const lastKey = useRef("");
  const told = useRef<string>(undefined);
  const urls = useRef<string[]>([]);
  const alive = useRef(true);
  const [of, setOf] = useState(clip);
  if (of !== clip) {
    setOf(clip);
    // Coming back to a clip asks for its picture again.
    lastKey.current = "";
    setGot(undefined);
    setError(undefined);
    setMissing(false);
  }

  /** Whether the newest ask is for the picture on screen, so the one just made is dropped and that ask with it. */
  const back = () => {
    if (next.current?.key !== lastKey.current) return false;
    next.current = undefined;
    return true;
  };

  const pump = async () => {
    if (out.current || !next.current) return;
    const ask = next.current;
    next.current = undefined;
    out.current = true;
    setBusy(true);
    try {
      const blob = await stills.get(ask.still, ask.grade, 640, ask.moving);
      // One of a clip that's no longer the one picked isn't shown.
      if (!alive.current || ask.clip !== clipNow.current) return;
      // Gone back to the picture that's on screen while this one was made: it isn't wanted.
      if (back()) return;
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      // Keep the one shown and the one before, which may still be painting.
      while (urls.current.length > 2) URL.revokeObjectURL(urls.current.shift() as string);
      lastKey.current = ask.key;
      setGot({ src: url, shot: ask.still, at: ask.at });
      setError(undefined);
      setMissing(false);
    } catch (e) {
      if (alive.current && ask.clip === clipNow.current && !back()) {
        setError(e instanceof Error ? e.message : String(e));
        // The picture on screen can't be made again: going back to it asks, and says why (#1191).
        if (ask.key === lastKey.current) lastKey.current = "";
        setMissing(noPicture(e));
        setGone(isGone(e));
        // Once for each still: the video it brings asks again, and would go round.
        if (isGone(e) && told.current !== ask.still) onGone?.();
        told.current = isGone(e) ? ask.still : undefined;
      }
    } finally {
      out.current = false;
      if (alive.current) setBusy(!!next.current);
      void pump();
    }
  };

  const grade = changed(g);
  const moving = useMoving(JSON.stringify(grade));
  // Settled, only a grade with a fine LUT looks any different, so only that is asked for again.
  const key = `${clip}|${still}|${JSON.stringify(grade)}|${moving && fine(g)}|${replaced}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the clip, the still, the grade and its LUT.
  useEffect(() => {
    if (!still) return;
    // Back to the picture on screen, A to B to A, makes a refusal of B moot, with a request out or not.
    if (key === lastKey.current) {
      setError(undefined);
      setMissing(false);
      // One out is queued: `back` drops it.
      if (!out.current) return;
    }
    next.current = { still, at, key, grade, clip, moving };
    void pump();
  }, [key]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new `video` asks again; the rest is as it is then.
  useEffect(() => {
    if (!still || !(error || lutGone)) return;
    next.current = { still, at, key, grade, clip, moving };
    void pump();
  }, [video]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const u of urls.current.splice(0)) URL.revokeObjectURL(u);
    };
  }, []);

  return {
    ...got,
    ...(got && got.shot === still && { at }),
    error,
    missing,
    gone: missing && gone,
    busy,
  };
}

/** Each look's thumbnail of `still`, made one after another so they don't crowd the engine. */
export function useLookThumbs(still: string | undefined, input: Grade["input"], looks: string[]) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const joined = looks.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `joined` stands for `looks`.
  useEffect(() => {
    if (!still) return;
    let gone = false;
    const made: string[] = [];
    setThumbs({});
    void (async () => {
      for (const look of looks) {
        try {
          const g = { ...(input !== "rec709" && { input }), look } as Partial<Grade>;
          const url = URL.createObjectURL(await stills.get(still, g, 160));
          if (gone) return URL.revokeObjectURL(url);
          made.push(url);
          setThumbs((t) => ({ ...t, [look]: url }));
        } catch (e) {
          // A look with no thumbnail shows its name alone. A clip with no picture has none for
          // any look, so the rest aren't asked.
          if (noPicture(e)) return;
        }
      }
    })();
    return () => {
      gone = true;
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [still, input, joined]);
  return thumbs;
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The colour tab's side of a match: what the project can be matched against and the LUTs
 * in the library, the reference picked, a file dropped, and the match of `clip` (of `video`
 * in `thread`). A match's answer is only kept for the clip it was asked of.
 */
export function useColour({ id: thread, project }: Thread, video: string, clip: string) {
  const [info, setInfo] = useState<ColourInfo>();
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState<"drop" | "match">();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ key: string; m: Matched }>();
  const alive = useRef(true);
  // Two videos can each have a clip c1, so a match belongs to the video and the clip.
  const key = `${video}\n${clip}`;
  const keyNow = useRef(key);
  keyNow.current = key;

  const { t } = useWorkspace();
  const asked = useRef(0);
  const load = useCallback(async () => {
    // Only the newest answer is used: an older one can come back after it.
    const mine = ++asked.current;
    try {
      const got = await colour.info(thread);
      if (alive.current && mine === asked.current) setInfo(got);
    } catch {
      // Without a list the pickers are empty, and a match still says what's wrong.
    }
  }, [thread]);
  useEffect(() => {
    alive.current = true;
    void load();
    const off = t.subscribe((m) => {
      // A file brought into the library is a reference too, and a whole thread arrives after a
      // reconnect, when this list may have failed to come (#953).
      if (m.type === "library" ? m.project === project : m.type === "thread" && m.thread === thread)
        void load();
    });
    return () => {
      alive.current = false;
      off();
    };
  }, [load, t, project, thread]);

  /** Sends `file` to be kept with the project and picks it. */
  const drop = async (file: File, folders: string[] = []) => {
    setBusy("drop");
    setError(undefined);
    try {
      const r = await unlessFolder(file, folders, () => colour.reference(thread, file));
      await load();
      if (alive.current) setPicked(r.path);
    } catch (e) {
      if (alive.current) setError(said(e));
    } finally {
      if (alive.current) setBusy(undefined);
    }
  };

  /** Matches the clip to the reference picked, at `strength`; the answer, or undefined if there's none to use. */
  const run = async (strength: number): Promise<Matched | undefined> => {
    if (!picked) return;
    const asked = key;
    setBusy("match");
    setError(undefined);
    try {
      const m = await colour.match(thread, { video, clip, reference: picked, strength });
      if (!alive.current || keyNow.current !== asked) return;
      setDone({ key: asked, m });
      void load();
      return m;
    } catch (e) {
      if (alive.current) setError(said(e));
    } finally {
      if (alive.current) setBusy(undefined);
    }
  };

  return {
    luts: info?.luts ?? [],
    references: info?.references ?? [],
    picked,
    pick: setPicked,
    busy,
    error,
    drop,
    run,
    result: done?.key === key ? done.m : undefined,
    forget: () => setDone(undefined),
  };
}
