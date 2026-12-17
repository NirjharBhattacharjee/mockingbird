import { type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * A row of tabs drawn as one switch, with a thumb that slides to the picked
 * one. The sidebar's Projects and Chat and the dock's tabs both use it, so
 * they look and move alike. The arrow keys move between tabs, Home and End
 * to the first and the last.
 */
export function Segmented<T extends string>(props: {
  label: string;
  tabs: readonly T[];
  value: T;
  onChange: (t: T) => void;
  name: (t: T) => ReactNode;
  /** Each tab's element id and the panel it controls, when there's one panel per tab list. */
  id?: (t: T) => string;
  controls?: string;
  title?: (t: T, n: number) => string;
  className?: string;
}) {
  const { tabs, value } = props;
  const list = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);

  // The thumb sits under the picked tab. Measured, because a tab is as wide as its name.
  useLayoutEffect(() => {
    const at = list.current?.querySelector<HTMLElement>(`[data-tab="${value}"]`);
    const t = thumb.current;
    if (!at || !t) return;
    const place = () => {
      t.style.width = `${at.offsetWidth}px`;
      t.style.transform = `translateX(${at.offsetLeft}px)`;
    };
    place();
    // It slides only once it has a place, so the page doesn't open with it sliding in.
    requestAnimationFrame(() => t.setAttribute("data-placed", ""));
    const seen = new ResizeObserver(place);
    seen.observe(at);
    return () => seen.disconnect();
  }, [value]);

  const go = (by: number, from = tabs.indexOf(value)) => {
    const next = tabs[(from + by + tabs.length) % tabs.length] as T;
    props.onChange(next);
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus(),
    );
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={props.label}
      className={cn("segmented", props.className)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(1);
        else if (e.key === "ArrowLeft") go(-1);
        else if (e.key === "Home") go(0, 0);
        else if (e.key === "End") go(0, tabs.length - 1);
        else return;
        e.preventDefault();
      }}
    >
      <span ref={thumb} className="segmented-thumb" aria-hidden />
      {tabs.map((t, n) => (
        <button
          key={t}
          type="button"
          role="tab"
          data-tab={t}
          id={props.id?.(t)}
          aria-selected={value === t}
          aria-controls={props.controls}
          tabIndex={value === t ? 0 : -1}
          title={props.title?.(t, n)}
          className="segmented-tab"
          onClick={() => props.onChange(t)}
        >
          {props.name(t)}
        </button>
      ))}
    </div>
  );
}
