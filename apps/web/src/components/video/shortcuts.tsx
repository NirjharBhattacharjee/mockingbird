import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../ui/button";

const KEYS = [
  ["Space", "plays and pauses"],
  ["← →", "step a frame"],
  ["S", "splits the clip at the player"],
  ["Ctrl or ⌘ and scroll", "zooms the timeline"],
];

/**
 * The timeline's keys, in a list that opens from a ? button. It closes with Esc, a click
 * outside it or Tab out of it, and the keyboard goes back to the button.
 */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only this list: Esc elsewhere on the page has its own meaning.
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);

  return (
    <span ref={root} className="relative">
      <Button
        ref={button}
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground in-[.dock]:rounded-(--corner) in-[.dock]:size-7 in-[.dock]:pointer-coarse:size-9"
        aria-label="Keyboard shortcuts"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <CircleHelp aria-hidden />
      </Button>
      {open && (
        <section
          id={id}
          aria-label="Keyboard shortcuts"
          // Upwards from the dock, which can be shorter than it.
          className="absolute right-0 z-30 mt-1 w-72 in-[.dock]:bottom-full in-[.dock]:mt-0 in-[.dock]:mb-1 rounded-md border bg-popover p-3 text-sm text-popover-foreground shadow-md"
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            {KEYS.map(([key, what]) => (
              <div key={key} className="contents">
                <dt className="font-medium">{key}</dt>
                <dd className="text-muted-foreground">{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </span>
  );
}
