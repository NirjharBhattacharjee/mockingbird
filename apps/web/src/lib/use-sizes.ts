import type { Thread } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "./context";
import { few } from "./few";

/**
 * The bytes in each of `threads`, by id, asked for once while they're shown (#1362): none are when
 * it's empty. 0 is one that can't be had, or has nothing. `total` waits until every answer is in,
 * so it's never a number on its way up.
 */
export function useSizes(threads: Thread[]): { of: (id: string) => number; total: number } {
  const { t } = useWorkspace();
  const known = useRef(new Map<string, number>());
  const [, seen] = useState(0);
  const ids = threads.map((x) => x.id).join(" ");
  useEffect(() => {
    const now = new Set(ids.split(" ").filter(Boolean));
    const all = known.current;
    // One brought back and settled again has another size.
    for (const id of all.keys()) if (!now.has(id)) all.delete(id);
    let off = false;
    few(
      [...now].filter((id) => !all.has(id)),
      async (id) => {
        const bytes = await t.size(id).catch(() => 0);
        if (off) return;
        all.set(id, bytes);
        seen((n) => n + 1);
      },
      () => off,
    );
    return () => {
      off = true;
    };
  }, [t, ids]);
  const all = threads.map((x) => known.current.get(x.id));
  return {
    of: (id) => known.current.get(id) ?? 0,
    total: all.includes(undefined) ? 0 : all.reduce<number>((sum, n) => sum + (n ?? 0), 0),
  };
}
