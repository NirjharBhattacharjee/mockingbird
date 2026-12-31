import { useEffect, useRef, useState } from "react";
import { rounded, typedNumber } from "@/lib/grade";
import { decimal } from "@/lib/hand";
import { cn } from "@/lib/utils";

/**
 * A value still at its default, or a choice not picked: as dim as the theme can go and still be
 * read (4.5:1), which on Latte is much less than on a dark one. The dock has a colour for it.
 */
export const DIM =
  "text-[color:light-dark(color-mix(in_oklab,var(--foreground)_90%,transparent),color-mix(in_oklab,var(--foreground)_70%,transparent))] in-[.dock]:text-(--rest)";

/**
 * A changed value, or the choice picked. A light theme has too little between DIM and its text
 * colour to tell them apart at a glance, so there it's the theme's own colour, darkened
 * just enough to be read at this size (4.5:1). In the dock it's bold instead, in every theme.
 */
export const SET =
  "text-[color:light-dark(color-mix(in_oklab,var(--primary)_88%,var(--foreground)),var(--foreground))] in-[.dock]:font-semibold in-[.dock]:text-foreground";

/**
 * A number to type. What's typed shows as it is until Enter or leaving the
 * field keeps it, and Escape puts back what was there. The arrows step what's
 * in the field (Shift by ten steps, Alt by a tenth) and keep it the same way,
 * so a run of presses is one change. What's typed outside the range is held
 * to it, and what isn't a number is refused with a sentence. Its box shows only
 * under the pointer or while it's typed in, and hangs past its column by its
 * padding, so the digits end where the column does. It's a ring: index.css gives every border
 * its colour, which a class can't take off.
 */
export function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
  className?: string;
  disabled?: boolean;
}) {
  const { value, min, max, step } = props;
  const shown = String(rounded(value, min, max));
  // What's being typed; nothing when the field shows the saved number. The ref is the same
  // text for the handler of the event after the one that changed it (Escape, then its blur).
  const [typed, setTyped] = useState<string>();
  const latest = useRef<string>(undefined);
  const [refused, setRefused] = useState<string>();
  const type = (s?: string) => {
    latest.current = s;
    setTyped(s);
    setRefused(undefined);
  };
  useEffect(() => {
    if (!props.disabled) return;
    latest.current = undefined;
    setTyped(undefined);
  }, [props.disabled]);
  const keep = () => {
    const raw = latest.current;
    if (raw === undefined) return;
    type();
    const v = typedNumber(raw, min, max);
    if (typeof v === "string") return setRefused(v);
    if (v !== value) props.onCommit(v);
  };
  return (
    <span className="relative inline-flex">
      <input
        aria-label={props.label}
        aria-invalid={refused !== undefined}
        inputMode="decimal"
        disabled={props.disabled}
        value={typed ?? shown}
        onFocus={(e) => {
          setRefused(undefined);
          e.currentTarget.select();
        }}
        onChange={(e) => type(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            type();
            e.currentTarget.blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            const from = decimal(latest.current ?? shown);
            if (from === undefined || Number.isNaN(from)) return;
            e.preventDefault();
            const by = step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
            // Rounded: a step back to nought can leave a sum like -8.7e-19, which isn't a
            // number as anyone types one.
            const to = Math.round((from + (e.key === "ArrowUp" ? by : -by)) * 1e6) / 1e6;
            const kept = typedNumber(String(to), min, max);
            if (typeof kept === "number") type(String(kept));
          }
        }}
        className={cn(
          "-mr-1.25 h-7 min-w-13 rounded-sm [field-sizing:content] bg-transparent px-1.25 text-right ring-inset text-(length:--text-secondary) tabular-nums outline-none transition-[background-color,box-shadow] duration-(--dur-1) hover:ring-1 hover:ring-input focus:ring-1 focus:ring-ring focus:bg-background focus:text-foreground disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-destructive in-[.dock]:rounded-(--corner) in-[.dock]:focus:bg-(--well) max-lg:h-8 pointer-coarse:h-8",
          props.className,
        )}
      />
      {refused && (
        <span
          role="alert"
          // Above it: under the last row there's no room left in the pane.
          className="absolute right-0 bottom-full z-10 mb-1 w-max max-w-52 rounded-md border border-border bg-popover px-2 py-1 text-(length:--text-label) text-popover-foreground shadow-md"
        >
          {refused}
        </span>
      )}
    </span>
  );
}
