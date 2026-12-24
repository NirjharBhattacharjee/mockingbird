import {
  GRADE_INPUTS,
  GRADE_RANGES,
  type Grade,
  type GradeInput,
  type GradeLook,
} from "@mockingbird/wire";
import { Check } from "lucide-react";
import { round } from "@/lib/grade";
import { useLookThumbs } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Lut } from "./lut";
import { Slider } from "./slider";
import { type Row, Sliders, TONE } from "./tone";

const INPUTS: Record<GradeInput, string> = {
  rec709: "Rec.709",
  slog3: "S-Log3",
  vlog: "V-Log",
  clog3: "C-Log3",
  logc3: "LogC3",
  applelog: "Apple Log",
};
const LOOK_NAMES: Record<GradeLook, string> = {
  clean: "Clean",
  punchy: "Punchy",
  "warm-film": "Warm film",
  "teal-orange": "Teal & orange",
  faded: "Faded",
};

/** How bright: the two basics, then the picture's brightest and darkest. */
const LIGHT: readonly Row[] = [
  ["exposure", "Exposure"],
  ["contrast", "Contrast"],
  ...TONE.filter(([k]) => k !== "vibrance"),
];
/** What colour: white balance, how much colour, then how deep. */
const COLOUR: readonly Row[] = [
  ["temperature", "Temp", "linear-gradient(90deg,#4b8bff,#d9d9d9 50%,#ffab4b)"],
  ["tint", "Tint", "linear-gradient(90deg,#4fd36b,#d9d9d9 50%,#e05ad6)"],
  ["saturation", "Saturation", "linear-gradient(90deg,#8a8a8a,#e8e8e8 33%,#ff5d7a 66%,#ffd24b)"],
  ...TONE.filter(([k]) => k === "vibrance"),
  ["density", "Density", "linear-gradient(90deg,#ff5d7a,#7a1f2e)"],
];
/** A page's sections side by side, as many as fit, each as wide as the others. */
export const SECTIONS =
  "grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] content-start gap-x-6 gap-y-3";
/** SECTIONS for Numbers, whose CDL needs 18.25rem (292 px) for its label and three fields. */
export const WIDE_SECTIONS =
  "grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(18.25rem,1fr))] content-start gap-x-6 gap-y-3";
const HEAD = "text-(length:--text-label) font-medium text-muted-foreground";

/** A row of choices, one picked, moved through with the arrows like any radio group. */
function Chips<T extends string>(props: {
  label: string;
  options: readonly T[];
  name: (t: T) => string;
  value: T;
  onPick: (t: T) => void;
  disabled?: boolean;
}) {
  const { options, value } = props;
  return (
    <div
      role="toolbar"
      aria-label={props.label}
      className="flex flex-wrap gap-1"
      onKeyDown={(e) => {
        const by =
          e.key === "ArrowRight" || e.key === "ArrowDown"
            ? 1
            : e.key === "ArrowLeft" || e.key === "ArrowUp"
              ? -1
              : 0;
        if (!by) return;
        e.preventDefault();
        const next = options[(options.indexOf(value) + by + options.length) % options.length] as T;
        props.onPick(next);
        (e.currentTarget.querySelector(`[data-value="${next}"]`) as HTMLElement | null)?.focus();
      }}
    >
      {options.map((o) => (
        <button
          key={o}
          type="button"
          data-value={o}
          aria-pressed={value === o}
          tabIndex={value === o ? 0 : -1}
          disabled={props.disabled}
          onClick={() => props.onPick(o)}
          className={cn(
            "h-8 rounded-md border border-border px-2 text-(length:--text-secondary) font-medium text-muted-foreground transition-[background-color,color,border-color] duration-(--dur-1) hover:border-input hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            value === o &&
              "border-primary bg-primary text-primary-foreground hover:text-primary-foreground",
          )}
        >
          {props.name(o)}
        </button>
      ))}
    </div>
  );
}

/**
 * The Basic page: light, colour and what the footage was shot in, and a
 * look with how much of it and a LUT. Picking the input and a look is enough
 * for a good picture from a log clip.
 */
export function Easy(props: {
  g: Grade;
  looks: GradeLook[];
  /** The names in the LUT library. */
  luts: string[];
  still?: string;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { g, looks } = props;
  const thumbs = useLookThumbs(props.still, g.input, looks);
  const pick = (p: Partial<Grade>) => {
    props.onLive(p);
    props.onCommit();
  };
  const rows = { g, onLive: props.onLive, onCommit: props.onCommit, disabled: props.disabled };
  return (
    <div className={SECTIONS}>
      <div className="grid content-start gap-1.5">
        <h4 className={HEAD}>Light</h4>
        <Sliders {...rows} label="Light" rows={LIGHT} />
      </div>
      <div className="grid content-start gap-1.5">
        <h4 className={HEAD}>Colour</h4>
        <Sliders {...rows} label="Colour" rows={COLOUR} />
        <section className="grid gap-1.5">
          <h4 className={HEAD}>Shot in</h4>
          <Chips
            label="Shot in"
            options={GRADE_INPUTS}
            name={(i) => INPUTS[i]}
            value={g.input}
            disabled={props.disabled}
            onPick={(input) => pick({ input })}
          />
        </section>
      </div>
      <section className="grid min-w-0 content-start gap-1.5" aria-label="Look">
        <h4 className={HEAD}>Look</h4>
        <div
          role="toolbar"
          aria-label="Look"
          className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5"
        >
          {looks.map((l) => {
            const on = g.look === l;
            return (
              <button
                key={l}
                type="button"
                aria-pressed={on}
                disabled={props.disabled}
                title={on ? `${LOOK_NAMES[l]}: click again for no look` : LOOK_NAMES[l]}
                onClick={() => pick({ look: on ? "" : l })}
                className="group grid content-start gap-1 text-left outline-none disabled:opacity-50"
              >
                <span
                  className={cn(
                    "relative block aspect-video overflow-hidden rounded-md bg-(--viewer) ring-1 ring-border transition-[box-shadow,transform] duration-(--dur-2) ease-(--ease-out) group-hover:-translate-y-px group-focus-visible:ring-2 group-focus-visible:ring-ring",
                    on && "ring-2 ring-primary",
                  )}
                >
                  {thumbs[l] && <img src={thumbs[l]} alt="" className="size-full object-cover" />}
                  {on && (
                    <Check
                      className="absolute top-1 right-1 size-3.5 rounded-full bg-primary p-0.5 text-primary-foreground"
                      aria-hidden
                    />
                  )}
                </span>
                <span
                  className={cn(
                    "text-(length:--text-label) leading-tight",
                    on ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {LOOK_NAMES[l]}
                </span>
              </button>
            );
          })}
        </div>
        <Slider
          label="Mix"
          range={GRADE_RANGES.lookMix}
          value={g.lookMix}
          disabled={props.disabled || g.look === ""}
          onLive={(v) => props.onLive({ lookMix: round("lookMix", v) })}
          onCommit={props.onCommit}
        />
        <Lut
          g={g}
          luts={props.luts}
          onLive={props.onLive}
          onCommit={props.onCommit}
          disabled={props.disabled}
        />
      </section>
    </div>
  );
}
