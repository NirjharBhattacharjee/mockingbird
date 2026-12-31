import { ChevronDown } from "lucide-react";
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { DIM, SET } from "./number";

/** A plain button in the dock: in its row, or on one of its raised parts. Outside the dock it does nothing. */
export const PLAIN =
  "in-[.dock]:rounded-(--corner) in-[.dock]:border-0 in-[.dock]:bg-(--picked) in-[.dock]:font-semibold in-[.dock]:text-foreground in-[.dock]:shadow-(--touch) in-[.dock]:ring-offset-(--raised) in-[.dock]:hover:bg-(--picked)/75";

/** The arrows go along a row of buttons, which is one stop for Tab: the picked one, by its tabIndex. */
export function along(e: KeyboardEvent<HTMLElement>) {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!by) return;
  const all = [...e.currentTarget.querySelectorAll("button")];
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  all[(at + by + all.length) % all.length]?.focus();
  e.preventDefault();
}

/** One of a few, as plain words on a section's line: the picked one is bright. */
export function Choices<T extends string>(props: {
  label: string;
  options: readonly {
    value: T;
    name: string;
    /** In full, for the tooltip. */
    title?: string;
    /** Said after the name, never shown. */
    said?: string;
    /** Marked under its name as changed. */
    changed?: boolean;
  }[];
  value: T;
  onPick: (v: T) => void;
}) {
  return (
    // The gap closes up with the page, so the hue curves' five fit a phone's width beside their
    // section's name. Narrower, it wraps. A finger's taller buttons reach up into the space over
    // the section, and not down over the graph under them.
    <div
      role="toolbar"
      aria-label={props.label}
      className="flex min-w-0 flex-wrap justify-end gap-x-[clamp(6px,2.7cqw-10.5px,12px)] gap-y-1.5 max-lg:-mt-2.25 max-lg:gap-y-0 @4xl/colour:shrink-0 @4xl/colour:flex-nowrap pointer-coarse:-mt-2.25 pointer-coarse:gap-y-0"
      onKeyDown={along}
    >
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={props.value === o.value}
          tabIndex={props.value === o.value ? 0 : -1}
          title={o.title}
          onClick={() => props.onPick(o.value)}
          className={cn(
            // Taller than its line, to be easy to hit, without moving what's under it.
            "-my-0.75 flex h-6 items-center whitespace-nowrap rounded-sm text-(length:--text-label) font-medium outline-none transition-colors duration-(--dur-1) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:my-0 max-lg:h-9 pointer-coarse:my-0 pointer-coarse:h-9",
            props.value === o.value ? SET : DIM,
          )}
        >
          <span className="relative">
            {o.name}
            {o.changed && (
              // Classic has no sky.
              <span
                className="absolute top-full left-[calc(50%-1.5px)] size-0.75 bg-[var(--ctp-sky,var(--chart-1))]"
                aria-hidden
              />
            )}
            {o.said && <span className="sr-only">{o.said}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/** One of a list, as a word and a chevron at the right end of its row. */
export function Dropdown(props: {
  label: string;
  value: string;
  options: readonly { value: string; name: string }[];
  onPick: (v: string) => void;
  /** Whether it's been changed: dim until then, as a number is. */
  set: boolean;
  disabled?: boolean;
}) {
  return (
    <span className="relative flex min-w-0 max-w-full items-center justify-self-end">
      <select
        aria-label={props.label}
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onPick(e.target.value)}
        className={cn(
          "h-7 min-w-0 max-w-full cursor-pointer appearance-none truncate rounded-sm bg-transparent pr-5 pl-1.5 text-right text-(length:--text-secondary) outline-none transition-colors duration-(--dur-1) [field-sizing:content] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-lg:h-8 pointer-coarse:h-8",
          props.set ? SET : DIM,
        )}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value} className="bg-popover text-popover-foreground">
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown
        className={cn(
          "pointer-events-none absolute right-0 size-3.5",
          DIM,
          props.disabled && "opacity-50",
        )}
        aria-hidden
      />
    </span>
  );
}
