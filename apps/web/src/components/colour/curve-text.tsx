import { curveError } from "@mockingbird/wire";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { DIM, SET } from "./number";

/** A curve's points to type, kept only when they make a curve. */
export function CurveText(props: {
  value: string;
  label: string;
  disabled?: boolean;
  onCommit: (v: string) => void;
}) {
  const { value } = props;
  const [text, setText] = useState(value);
  // The same, for the blur right after what changed it.
  const latest = useRef(value);
  const [why, setWhy] = useState<string>();
  const type = useCallback((s: string) => {
    latest.current = s;
    setText(s);
    setWhy(undefined);
  }, []);
  useEffect(() => type(value), [type, value]);
  const keep = () => {
    const to = latest.current.trim();
    const err = curveError(to);
    setWhy(err);
    if (!err && to !== value) props.onCommit(to);
  };
  return (
    <div className="relative">
      <input
        aria-label={props.label}
        aria-invalid={!!why}
        placeholder="No change"
        title="The curve's points, to type: x/y pairs from 0 to 1"
        disabled={props.disabled}
        value={text}
        onChange={(e) => type(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === "Escape") type(value);
          else if (e.key !== "Enter") return;
          e.currentTarget.blur();
        }}
        className={cn(
          "-mx-1.25 block h-7 w-[calc(100%+0.625rem)] rounded-sm bg-transparent px-1.25 text-center ring-inset text-(length:--text-label) tabular-nums outline-none transition-[background-color,box-shadow] duration-(--dur-1) placeholder:text-current hover:ring-1 hover:ring-input focus:ring-1 focus:ring-ring focus:bg-background focus:text-foreground disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-destructive in-[.dock]:rounded-(--corner) in-[.dock]:focus:bg-(--well)",
          text === "" ? DIM : SET,
        )}
      />
      {why && (
        <span
          role="alert"
          className="absolute bottom-full left-1/2 z-10 mb-1 w-max max-w-full -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-(length:--text-label) text-popover-foreground shadow-md"
        >
          {why}
        </span>
      )}
    </div>
  );
}
