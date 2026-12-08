import type { ThreadVideo } from "@mockingbird/wire";
import { useRef, useState } from "react";

/**
 * One change to the thread's video at a time. It stays busy after the
 * server's yes until the video has been fetched again, so the next change is
 * never worked out from a timeline that's out of date. A no leaves its
 * sentence in `error` and nothing else changed.
 */
export function useChange(video: ThreadVideo, reload: () => void) {
  const latest = useRef(video);
  latest.current = video;
  // `true` while the request is out; then the video it was answered against.
  const [held, setHeld] = useState<ThreadVideo | true>();
  const [error, setError] = useState<string>();
  const busy = held === true || held === video;

  const run = async (call: () => Promise<unknown>) => {
    if (busy) return;
    setHeld(true);
    setError(undefined);
    try {
      await call();
      setHeld(latest.current);
      reload();
    } catch (e) {
      setHeld(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return { busy, error, run };
}
