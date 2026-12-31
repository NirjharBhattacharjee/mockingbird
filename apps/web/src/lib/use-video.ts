import { type Rendering, type ThreadVideo, unmadeSaid } from "@mockingbird/wire";
import { useCallback, useEffect, useRef, useState } from "react";
import { remember } from "./seen";
import type { Transport } from "./transport";
import { AGAIN_MS, goneOn, refreshes, wait } from "./video";

export type VideoState = {
  video?: ThreadVideo;
  /** The last fetch failed; any `video` is from before it. */
  error?: string;
  /** The server has no video side (an older one answers 404), so the panel stays hidden. */
  missing?: boolean;
  /** The draft on its way, from the last fetch or a newer `render` message. */
  rendering?: Rendering;
  /**
   * The video is the one from this thread's last visit, not fetched again yet: it's for looking
   * at, and nothing on it can be changed until the fetch lands (#570). Its order may be old.
   */
  stale?: boolean;
  /** Which fetch brought `video`, by `fetches`: a higher one began later. */
  asked?: number;
  /** Why the last draft failed, until another starts. */
  failed?: string;
  /**
   * What that draft was of, when it failed for a file that can't be found, or the project's folder:
   * over once they're all back, and until then `failed` names those still gone (#909).
   */
  lost?: { video: string; full?: boolean };
  /** Fetches again at once, after a change the page made. */
  reload: () => void;
  /** Lists the next older versions too (#568), until the thread changes. */
  older: () => void;
};

/** Each thread's video as it was last fetched, shown at once when it's opened again (#570). */
const seen = new Map<string, ThreadVideo>();

/** Why the last draft failed, as `video` is now: nothing once every file and LUT it needed is back. */
function stillFailed({ failed, lost }: Pick<VideoState, "failed" | "lost">, video: ThreadVideo) {
  if (!lost || video.away) return { failed, lost };
  const its = video.timelines.filter((tl) => tl.name === lost.video);
  const [names, luts] = [its.flatMap(goneOn), its.flatMap((tl) => tl.lutsGone ?? [])];
  return names.length || luts.length ? { failed: unmadeSaid(names, lost.full, luts), lost } : {};
}

/** How many fetches of a video this page has begun. A count, as a browser's clock can stand still between two. */
let begun = 0;
export const fetches = () => begun;

/** How many more versions each `older` lists: the server's own first page. */
const PAGE = 30;

/**
 * The open thread's video: fetched when the thread opens, and again when one
 * of its turns ends, a tool finishes, the thread is sent whole, the
 * projects and threads change (another thread may have kept its edit) or its
 * project's library does (its fonts are the video's to offer),
 * since any of those may mean a render or a version. A `render` message
 * moves the draft's progress along, and one without a fraction (started,
 * done) fetches again. The last answer stays on screen while the next is on its way,
 * and a thread opened before in this page shows its last answer at once (#570).
 * Those fetches are at most once a second; `reload`'s isn't held back.
 */
export function useVideo(
  t: Transport,
  thread: string | undefined,
  project: string | undefined,
): VideoState {
  const [s, set] = useState<Omit<VideoState, "reload" | "older"> & { thread?: string }>({});
  const soon = useRef((_fresh?: boolean) => {});
  /** How many versions to ask for; 0 is the server's own number. */
  const shown = useRef(0);

  useEffect(() => {
    if (!thread) return;
    shown.current = 0;
    // A thread seen before shows as it was while it's fetched again, with no skeleton.
    const was = seen.get(thread);
    if (was) set({ thread, video: was, rendering: was.rendering, stale: true });
    let alive = true;
    let last = 0;
    let asked = 0;
    // Counts `render` messages, so a fetch that one overtook doesn't put the draft's progress back.
    let heard = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Once in a row: a git that hangs each time would hold the server again and again (#1092).
    let again = true;
    // Deleted, it has no video to ask for, though the page takes a moment to let go of it.
    let gone = false;
    const load = async () => {
      timer = undefined;
      if (gone) return;
      last = Date.now();
      // Only the newest fetch's answer is shown: an older one can come back after it.
      const mine = ++asked;
      const current = () => alive && mine === asked;
      const before = heard;
      const began = ++begun;
      try {
        const video = await t.video(thread, shown.current || undefined);
        if (!current()) return;
        remember(seen, thread, video);
        again = true;
        set((now) => ({
          thread,
          video,
          asked: began,
          rendering: heard === before || now.thread !== thread ? video.rendering : now.rendering,
          ...(now.thread === thread && stillFailed(now, video)),
        }));
      } catch (e) {
        if (!current()) return;
        const { status } = e as { status?: number };
        if (status === 404) return set({ thread, missing: true });
        if (status === 503 && again) {
          again = false;
          timer ??= setTimeout(load, AGAIN_MS);
        }
        const error = e instanceof Error ? e.message : String(e);
        set((now) => ({ ...(now.thread === thread ? now : {}), thread, error }));
      }
    };
    soon.current = (fresh) => {
      // After the page's own change, an answer already on its way may be from before it. The
      // fetch that replaces it isn't held to once a second: it would leave the old answer on
      // screen that long, though a fetch the change's own `state` message started was fresh (#441).
      if (!fresh) {
        timer ??= setTimeout(load, wait(last, Date.now()));
        return;
      }
      clearTimeout(timer);
      load();
    };
    load();
    const off = t.subscribe((m) => {
      // A project or thread changed: the video may have been kept from another thread (#421).
      if (m.type === "state") {
        gone = !m.state.projects.some((p) => p.threads.some((x) => x.id === thread));
        return soon.current();
      }
      // A font brought into the library can be picked for a text (#463).
      if (m.type === "library") {
        if (m.project === project) soon.current();
        return;
      }
      if (!("thread" in m) || m.thread !== thread) return;
      // A whole thread arrives after a reconnect, when items may have been missed.
      if (m.type === "thread" || (m.type === "item" && refreshes(m.item))) soon.current();
      if (m.type !== "render") return;
      heard++;
      const { video, fraction, full, queued, waiting } = m;
      const rendering = m.done ? undefined : { video, fraction, full, queued, waiting };
      // Kept even before the first answer: the video itself never says a draft failed.
      set((now) => ({
        ...(now.thread === thread ? now : {}),
        thread,
        rendering,
        failed: m.error,
        lost: m.gone && { video, full },
      }));
      if (m.fraction === undefined) soon.current();
    });
    // Back from the Finder or another app: a file may have been moved, deleted or put back (#909).
    const back = () => soon.current();
    window.addEventListener("focus", back);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("focus", back);
      off();
    };
  }, [t, thread, project]);

  const reload = useCallback(() => soon.current(true), []);
  const older = useCallback(() => {
    shown.current = (shown.current || PAGE) + PAGE;
    soon.current(true);
  }, []);
  // Another thread's answer, still on screen for a moment after switching, isn't shown.
  // Until then a thread seen before shows what it was.
  if (s.thread === thread) return { ...s, reload, older };
  const was = thread ? seen.get(thread) : undefined;
  return was
    ? { video: was, rendering: was.rendering, stale: true, reload, older }
    : { reload, older };
}
