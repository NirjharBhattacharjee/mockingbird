import { apply, type Item } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { remember } from "./seen";
import type { Transport } from "./transport";

/** Each thread's conversation as it was last seen, shown again at once when it's opened (#570). */
const seen = new Map<string, Item[]>();

/**
 * A thread's conversation as it happens: watched while `thread` is set, and
 * empty until the server sends it, unless it was seen in this page before.
 * One socket watches several threads, so the open thread and the side chat
 * each use one of these.
 */
export function useItems(t: Transport, thread: string | undefined): Item[] {
  const [items, setItems] = useState<{ thread?: string; items: Item[] }>({ items: [] });
  useEffect(() => {
    setItems({ thread, items: (thread && seen.get(thread)) || [] });
    if (!thread) return;
    // Listening before watching, so the conversation the watch sends back isn't missed. The
    // watch's answer is the whole conversation, so one seen before is replaced, never added to.
    const off = t.subscribe((m) =>
      setItems((now) => {
        const next = apply(now.items, thread, m);
        if (next !== now.items) remember(seen, thread, next);
        return next === now.items ? now : { thread, items: next };
      }),
    );
    t.watch(thread);
    return () => {
      off();
      t.unwatch(thread);
    };
  }, [t, thread]);
  // Until the effect runs, the last thread's conversation is still held: never shown for this one.
  return items.thread === thread ? items.items : (thread && seen.get(thread)) || [];
}
