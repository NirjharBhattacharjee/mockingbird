import type { ThreadVideo } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";

/**
 * One change to the thread's video at a time. It stays busy after the
 * server's yes until the video has been fetched again, so the next change is
 * never sent before the timeline is up to date. A change asked for while
 * busy waits and goes next (#424), never dropped. A no leaves its sentence
 * in `error` and nothing else changed, and drops the changes waiting: they
 * were asked for on the understanding that it would be made.
 */
export function useChange(video: ThreadVideo, reload: () => void) {
  const latest = useRef(video);
  latest.current = video;
  // `true` while the request is out; then the video it was answered against.
  const [held, setHeld] = useState<ThreadVideo | true>();
  const [error, setError] = useState<string>();
  const busy = held === true || held === video;
  /** Changes asked for while one is being made, oldest first. */
  const waiting = useRef<(() => Promise<unknown>)[]>([]);
  /** Set the moment a change goes out, before `busy` can say so. */
  const out = useRef(false);

  const go = async (call: () => Promise<unknown>) => {
    out.current = true;
    setHeld(true);
    setError(undefined);
    try {
      await call();
      setHeld(latest.current);
      reload();
    } catch (e) {
      // Here, not in the effect: `held` may never have shown as busy, so the effect wouldn't run.
      waiting.current = [];
      out.current = false;
      setHeld(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the next change goes when busy ends, and only then.
  useEffect(() => {
    if (busy) return;
    out.current = false;
    const next = waiting.current.shift();
    if (next) go(next);
  }, [busy]);

  const run = (call: () => Promise<unknown>) => {
    if (busy || out.current) waiting.current.push(call);
    else go(call);
  };
  return { busy, error, run };
}
