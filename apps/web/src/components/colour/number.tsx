import { useEffect, useRef, useState } from "react";
import { rounded, typedNumber } from "@/lib/grade";
import { decimal } from "@/lib/hand";
import { cn } from "@/lib/utils";

/**
 * A number to type. What's typed shows as it is until Enter or leaving the
 * field keeps it, and Escape puts back what was there. The arrows step what's
 * in the field (Shift by ten steps, Alt by a tenth) and keep it the same way,
 * so a run of presses is one change. What's typed outside the range is held
 * to it, and what isn't a number is refused with a sentence.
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
          "h-8 w-14 rounded-sm border border-transparent bg-transparent px-1 text-right font-mono text-(length:--text-secondary) tabular-nums outline-none transition-colors duration-(--dur-1) hover:border-border focus:border-ring focus:bg-background disabled:opacity-50 aria-invalid:border-destructive",
          props.className,
        )}
      />
      {refused && (
        <span
          role="alert"
          className="absolute top-full right-0 z-10 mt-1 w-max max-w-52 rounded-md border border-border bg-popover px-2 py-1 text-(length:--text-label) text-popover-foreground shadow-md"
        >
          {refused}
        </span>
      )}
    </span>
  );
}
