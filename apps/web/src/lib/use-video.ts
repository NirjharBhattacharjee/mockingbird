import type { ThreadVideo } from "@mockingbird/wire";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Transport } from "./transport";
import { refreshes, wait } from "./video";

export type VideoState = {
  video?: ThreadVideo;
  /** The last fetch failed; any `video` is from before it. */
  error?: string;
  /** The server has no video side (an older one answers 404), so the panel stays hidden. */
  missing?: boolean;
  /** Fetches again, at most once a second. */
  reload: () => void;
};

/**
 * The open thread's video: fetched when the thread opens, and again when one
 * of its turns ends or a tool finishes, since either may have rendered or
 * saved a version. The last answer stays on screen while the next is on its way.
 */
export function useVideo(t: Transport, thread: string | undefined): VideoState {
  const [s, set] = useState<Omit<VideoState, "reload"> & { thread?: string }>({});
  const soon = useRef(() => {});

  useEffect(() => {
    if (!thread) return;
    let alive = true;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      timer = undefined;
      last = Date.now();
      try {
        const video = await t.video(thread);
        if (alive) set({ thread, video });
      } catch (e) {
        if (!alive) return;
        if ((e as { status?: number }).status === 404) return set({ thread, missing: true });
        const error = e instanceof Error ? e.message : String(e);
        set((now) => ({ ...(now.thread === thread ? now : {}), thread, error }));
      }
    };
    soon.current = () => {
      timer ??= setTimeout(load, wait(last, Date.now()));
    };
    load();
    const off = t.subscribe((m) => {
      if (m.type === "item" && m.thread === thread && refreshes(m.item)) soon.current();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      off();
    };
  }, [t, thread]);

  const reload = useCallback(() => soon.current(), []);
  // Another thread's answer, still on screen for a moment after switching, isn't shown.
  return s.thread === thread ? { ...s, reload } : { reload };
}
