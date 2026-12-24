import type { ThreadVideo } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { leave, refused, settled } from "./leftover";

const BEFORE = "Something you asked for before you left this conversation wasn't done.";

/** `no` without being told to wait for an agent that has finished. */
const unwaited = (no: string) => no.replace(/Wait for the agent to finish[^.]*\.\s*/g, "").trim();

/**
 * One change to the thread's video at a time. It stays busy after the
 * server's yes until the video has been fetched again, so the next change is
 * never sent before the timeline is up to date. A change asked for while
 * busy waits and goes next (#424), never dropped. A no leaves its sentence
 * in `error` and nothing else changed, and the changes waiting are still
 * sent (#559). The page draws no change before the server's yes, so each of
 * them was worked out, and checked by its field, on the video without the
 * one refused: none can need it. The sentence stays while they're made, and
 * goes when a change is asked for with none going. Changes still
 * waiting when the editor goes (another conversation opened mid-save) are
 * sent anyway, in order, after the one out (#429). `thread` names what they're
 * for: a no to one of those is said when that conversation is opened again,
 * and the next editor of it waits for them before it sends (see `leftover.ts`).
 */
export function useChange(
  video: ThreadVideo,
  reload: () => void,
  thread: string,
  /** The agent is working on the video, so changes are refused until it's done. */
  working = false,
) {
  const latest = useRef(video);
  latest.current = video;
  const idle = useRef(!working);
  idle.current = !working;
  // `true` while the request is out; then the video it was answered against.
  const [held, setHeld] = useState<ThreadVideo | true>();
  const [error, setError] = useState<string>();
  const busy = held === true || held === video;
  /** Changes asked for while one is being made, oldest first. */
  const waiting = useRef<(() => Promise<unknown>)[]>([]);
  /** Set the moment a change goes out, before `busy` can say so. */
  const out = useRef(false);
  /** The change out now, which the ones waiting follow once the editor is gone. */
  const sending = useRef<Promise<unknown>>(undefined);

  const go = async (call: () => Promise<unknown>) => {
    out.current = true;
    setHeld(true);
    try {
      // A conversation reopened while the last editor's changes are still going waits for them.
      sending.current = settled(thread).then(call);
      await sending.current;
      setHeld(latest.current);
      reload();
    } catch (e) {
      setError((nos) => refused(nos, e));
      // Nothing changed, so there's no video to wait for: the next one goes now. Here, not in
      // the effect: `held` may never have shown as busy, so the effect wouldn't run.
      const next = waiting.current.shift();
      if (next) return void go(next);
      out.current = false;
      setHeld(undefined);
    }
  };

  // On `held` too: a save answered before the page drew it never shows as busy (#1104).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the next change goes when busy ends, and only then.
  useEffect(() => {
    if (busy) return;
    out.current = false;
    const next = waiting.current.shift();
    if (next) go(next);
  }, [busy, held]);

  // Being told to wait for the agent is over once it has finished (#1104).
  useEffect(() => {
    if (!working) setError((no) => no && (unwaited(no) || undefined));
  }, [working]);

  // What the last editor of this conversation was told no to, said now that someone's back.
  useEffect(() => {
    void settled(thread).then((no) => {
      // The agent may have finished while the person was away.
      if (no) setError(`${BEFORE} ${idle.current ? unwaited(no) : no}`.trim());
    });
  }, [thread]);

  useEffect(
    () => () => {
      const rest = waiting.current.splice(0);
      // The one out and the ones waiting go on without the editor; a no is kept for the next.
      if (out.current || rest.length > 0) leave(thread, sending.current, rest);
    },
    [thread],
  );

  const run = (asked: () => Promise<unknown>) => {
    const done = told;
    const call = done ? answering(asked, done) : asked;
    if (busy || out.current) return void waiting.current.push(call);
    // A new change with none going: what was refused before isn't about it.
    setError(undefined);
    go(call);
  };
  /** Forgets the last no, as when the person moves on to something else. */
  const clear = () => setError(undefined);
  // Busy to the page until the last one waiting is in: between two, `busy` is false for a render,
  // and what waits for the changes (focus, a field's sent text) would take that for the end.
  return { busy: busy || waiting.current.length > 0, error, run, clear };
}

/**
 * `asked`, with `done` told its answer. `done` runs on its own: a throw in it
 * (a listener, say) is reported, and neither turns a change that landed into a
 * refusal nor hides why one was refused.
 */
export function answering(asked: () => Promise<unknown>, done: (ok: boolean) => void) {
  const tell = (ok: boolean) => {
    try {
      done(ok);
    } catch (e) {
      reportError(e);
    }
  };
  return () =>
    asked().then(
      (r) => {
        tell(true);
        return r;
      },
      (e) => {
        tell(false);
        throw e;
      },
    );
}

let told: ((ok: boolean) => void) | undefined;

/**
 * Runs `ask`, which asks for a change, and tells `done` whether that change
 * was made, when it's answered (#675). Told here, not through a view, so it
 * reaches the page even if what asked has gone by then, as Colour does when
 * another tab is picked mid-save.
 */
export function whenAnswered(done: (ok: boolean) => void, ask: () => void) {
  told = done;
  try {
    ask();
  } finally {
    told = undefined;
  }
}
