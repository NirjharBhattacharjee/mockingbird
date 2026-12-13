import { apply, type Item } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import type { Transport } from "./transport";

/**
 * A thread's conversation as it happens: watched while `thread` is set, and
 * empty until the server sends it. One socket watches several threads, so the
 * open thread and the side chat each use one of these.
 */
export function useItems(t: Transport, thread: string | undefined): Item[] {
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    setItems([]);
    if (!thread) return;
    // Listening before watching, so the conversation the watch sends back isn't missed.
    const off = t.subscribe((m) => setItems((now) => apply(now, thread, m)));
    t.watch(thread);
    return () => {
      off();
      t.unwatch(thread);
    };
  }, [t, thread]);
  return items;
}
