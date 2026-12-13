import type { Grade } from "@mockingbird/wire";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { changed, noPicture, stills } from "./grade";

/**
 * What the colour tab puts in the player: the engine's graded still while
 * the tab is open, the frame as shot while compare is held, and `at`, the
 * timeline's moment they're of. The player shows `before` over `graded`
 * when `compare` is on, and the video when neither is set or it's playing.
 * `plain` when the clip has no grade. `playing` is the player's side: the
 * tab holds its moment while it's on.
 */
export type Shown = {
  graded?: string;
  before?: string;
  compare?: boolean;
  at?: number;
  plain?: boolean;
  playing?: boolean;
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
    shown = { playing: shown.playing };
    for (const fn of heard) fn();
  },
  subscribe(fn: () => void) {
    heard.add(fn);
    return () => void heard.delete(fn);
  },
};

/** The player's side of the colour tab. */
export const useViewer = () => useSyncExternalStore(viewer.subscribe, viewer.get, viewer.get);

/**
 * The graded still of `still` for `g`, asked of the engine one request at a
 * time. A grade that moves on while one is out waits, and only the newest
 * waiting goes next, so the picture never steps back to an older grade. A
 * failure keeps the last good picture and says so in `error`, and `missing`
 * when it's that the clip has no picture at all. A new `clip`
 * takes the last one's picture down at once, so it's never shown as this one.
 */
export function usePreview(still: string | undefined, g: Grade, clip?: string) {
  const [src, setSrc] = useState<string>();
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const out = useRef(false);
  const next = useRef<{ still: string; key: string; grade: Partial<Grade>; clip?: string }>(
    undefined,
  );
  const clipNow = useRef(clip);
  clipNow.current = clip;
  const lastKey = useRef("");
  const urls = useRef<string[]>([]);
  const alive = useRef(true);
  const [of, setOf] = useState(clip);
  if (of !== clip) {
    setOf(clip);
    // Coming back to a clip asks for its picture again.
    lastKey.current = "";
    setSrc(undefined);
    setError(undefined);
    setMissing(false);
  }

  const pump = async () => {
    if (out.current || !next.current) return;
    const ask = next.current;
    next.current = undefined;
    out.current = true;
    setBusy(true);
    try {
      const blob = await stills.get(ask.still, ask.grade, 640);
      // One of a clip that's no longer the one picked isn't shown.
      if (!alive.current || ask.clip !== clipNow.current) return;
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      // Keep the one shown and the one before, which may still be painting.
      while (urls.current.length > 2) URL.revokeObjectURL(urls.current.shift() as string);
      lastKey.current = ask.key;
      setSrc(url);
      setError(undefined);
      setMissing(false);
    } catch (e) {
      if (alive.current && ask.clip === clipNow.current) {
        setError(e instanceof Error ? e.message : String(e));
        setMissing(noPicture(e));
      }
    } finally {
      out.current = false;
      if (alive.current) setBusy(!!next.current);
      void pump();
    }
  };

  const grade = changed(g);
  const key = `${still}|${JSON.stringify(grade)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the still and the grade.
  useEffect(() => {
    if (!still || key === lastKey.current) return;
    next.current = { still, key, grade, clip };
    void pump();
  }, [key]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const u of urls.current.splice(0)) URL.revokeObjectURL(u);
    };
  }, []);

  return { src, error, missing, busy };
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
