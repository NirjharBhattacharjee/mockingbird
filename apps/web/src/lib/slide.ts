import { type RefObject, useLayoutEffect } from "react";

/** Where the last picked row's bar was, from the top of the page, when it was let go. */
let last: number | undefined;

/**
 * The picked row's bar slides in from the row picked before (states.css
 * `.row[data-sliding]`). A row let go says where its bar was in its effect's
 * cleanup, which React runs before the newly picked row's effect in the same
 * commit, wherever the two rows are in the list.
 */
export function useSlide(ref: RefObject<HTMLElement | null>, picked: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!picked || !el) return;
    const top = el.getBoundingClientRect().top;
    if (last !== undefined && last !== top) {
      el.style.setProperty("--slide", `${last - top}px`);
      el.dataset.sliding = "";
      getComputedStyle(el, "::before").transform; // lands it there before it moves
      delete el.dataset.sliding;
    }
    last = undefined;
    return () => {
      const r = el.getBoundingClientRect();
      // A row taken out of the page has no place to slide from.
      if (r.height) last = r.top;
      // Only the row picked in this same commit slides from it: a row let go with none picked, or
      // unmounted, leaves nothing for a later pick.
      queueMicrotask(() => {
        last = undefined;
      });
    };
  }, [picked, ref]);
}
