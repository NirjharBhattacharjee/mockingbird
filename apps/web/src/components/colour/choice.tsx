import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { DIM } from "./number";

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
    /** A dot before the name. */
    dot?: string;
  }[];
  value: T;
  onPick: (v: T) => void;
}) {
  return (
    // The gap closes up with the page, so the hue curves' five fit a phone's width beside their
    // section's name. Narrower, it wraps; a finger's taller buttons then sit a line's gap apart.
    <div
      role="toolbar"
      aria-label={props.label}
      className="flex min-w-0 flex-wrap justify-end gap-x-[clamp(6px,2.7cqw-10.5px,12px)] gap-y-1.5 max-lg:gap-y-5.5 @4xl/colour:shrink-0 @4xl/colour:flex-nowrap pointer-coarse:gap-y-5.5"
    >
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={props.value === o.value}
          title={o.title}
          onClick={() => props.onPick(o.value)}
          className={cn(
            // Taller than its line, to be easy to hit, without moving what's under it.
            "-my-0.75 flex h-6 items-center gap-1.25 whitespace-nowrap rounded-sm text-(length:--text-label) font-medium outline-none transition-colors duration-(--dur-1) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:-my-2.75 max-lg:h-10 pointer-coarse:-my-2.75 pointer-coarse:h-10",
            props.value === o.value ? "text-foreground" : DIM,
          )}
        >
          {o.dot && (
            <span className="size-1.5 rounded-full" style={{ background: o.dot }} aria-hidden />
          )}
          <span>
            {o.name}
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
          props.set ? "text-foreground" : DIM,
        )}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value} className="bg-popover text-popover-foreground">
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown
        className={cn("pointer-events-none absolute right-0 size-3.5", DIM)}
        aria-hidden
      />
    </span>
  );
}
