import { useId, useState } from "react";
import { stepped } from "@/lib/hand";
import { cn, composing } from "@/lib/utils";
import { Input, Label, Textarea } from "../ui/input";

/** Tall enough for a finger where the panel fills a narrow window, or on a touch screen. */
export const TOUCH = "max-lg:h-10 pointer-coarse:h-10";

/**
 * A field that makes its change when it's left or Enter is pressed. In one of
 * several lines, Shift with Enter starts a new one.
 */
export function Field(props: {
  label: string;
  /** What a screen reader calls it, when the label alone says too little. */
  name?: string;
  value: string;
  /** Text that can have line breaks. */
  lines?: boolean;
  /** A number, such as seconds, a tenth at a time by its arrows. */
  number?: boolean;
  /** What the number is of, shown when it's pointed at. */
  hint?: string;
  /** Said after the number in the dock, which has no sentence under it. */
  unit?: string;
  /** The least and most the arrows go to; from 0 up without it. */
  range?: readonly [number, number];
  disabled: boolean;
  /** A refusal is about this field; `describedBy` is the sentence's id. */
  invalid?: boolean;
  describedBy?: string;
  onCommit: (typed: string) => void;
}) {
  const id = useId();
  // What's being typed; nothing once it's sent, so the field shows the timeline's own value.
  const [typed, setTyped] = useState<string>();
  const commit = () => {
    if (typed === undefined) return;
    setTyped(undefined);
    props.onCommit(typed);
  };
  const common = {
    id,
    "aria-label": props.name,
    "aria-invalid": props.invalid,
    "aria-describedby": props.describedBy,
    "data-hand": props.name ?? props.label,
    className: cn(
      props.number && "w-24 tabular-nums",
      // In the dock's one line: as wide as what's in it, and a box only while it's pointed at or used.
      "in-[.dock]:h-7 in-[.dock]:min-h-7 in-[.dock]:px-1.5 in-[.dock]:text-(length:--text-panel) in-[.dock]:shadow-none",
      props.number &&
        "in-[.dock]:field-sizing-content in-[.dock]:w-auto in-[.dock]:min-w-8 in-[.dock]:border-transparent! in-[.dock]:bg-transparent in-[.dock]:hover:border-input!",
      props.lines && "in-[.dock]:w-64",
      props.lines ? "max-lg:min-h-10 pointer-coarse:min-h-10" : TOUCH,
    ),
    disabled: props.disabled,
    value: typed ?? props.value,
    onChange: (e: { target: { value: string } }) => setTyped(e.target.value),
    onBlur: commit,
  };
  return (
    <div
      title={props.hint}
      className={cn(
        "grid gap-1 in-[.dock]:flex in-[.dock]:items-center",
        !props.number && "min-w-0",
      )}
    >
      <Label
        htmlFor={id}
        className="shrink-0 text-xs font-normal text-muted-foreground in-[.dock]:text-(length:--text-panel)"
      >
        {props.label}
      </Label>
      {props.lines ? (
        <Textarea
          {...common}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || composing(e.nativeEvent)) return;
            e.preventDefault();
            commit();
          }}
        />
      ) : (
        <Input
          {...common}
          // Text, not a number field: that drops a decimal comma as it's typed (#423).
          inputMode={props.number ? "decimal" : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composing(e.nativeEvent)) commit();
            // The arrows step a tenth, as a number field's do.
            const by = props.number && { ArrowUp: 0.1, ArrowDown: -0.1 }[e.key];
            if (!by) return;
            const next = stepped(typed ?? props.value, by, props.range ?? [0, Infinity]);
            if (next === undefined) return;
            e.preventDefault();
            setTyped(next);
          }}
        />
      )}
      {props.unit && (
        <span
          aria-hidden
          className="-ml-1.5 hidden text-(length:--text-panel) text-muted-foreground in-[.dock]:inline"
        >
          {props.unit}
        </span>
      )}
    </div>
  );
}
