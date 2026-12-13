import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A number to type: Enter or leaving the field keeps it, Escape puts back
 * what was there, and the arrows nudge it (Shift by ten steps, Alt by a
 * tenth). What's typed outside the range is held to it.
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
  const shown = String(Math.round(value * 1000) / 1000);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(shown);
  }, [shown, editing]);
  const keep = (raw: string) => {
    const v = Number(raw);
    setEditing(false);
    if (raw.trim() === "" || !Number.isFinite(v)) return setText(shown);
    props.onCommit(Math.min(max, Math.max(min, v)));
  };
  return (
    <input
      aria-label={props.label}
      inputMode="decimal"
      disabled={props.disabled}
      value={text}
      onFocus={(e) => {
        setEditing(true);
        e.currentTarget.select();
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => keep(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          setText(shown);
          setEditing(false);
          e.currentTarget.blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const by = step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
          const v = Math.min(max, Math.max(min, value + (e.key === "ArrowUp" ? by : -by)));
          props.onCommit(Math.round(v * 1000) / 1000);
        }
      }}
      className={cn(
        "h-6 w-14 rounded-sm border border-transparent bg-transparent px-1 text-right font-mono text-(length:--text-secondary) tabular-nums outline-none transition-colors duration-(--dur-1) hover:border-border focus:border-ring focus:bg-background disabled:opacity-50",
        props.className,
      )}
    />
  );
}
