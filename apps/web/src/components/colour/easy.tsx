import {
  GRADE_ABOUT,
  GRADE_DEFAULTS,
  GRADE_INPUTS,
  GRADE_RANGES,
  type Grade,
  type GradeInput,
  type GradeLook,
} from "@mockingbird/wire";
import { Ban } from "lucide-react";
import { round } from "@/lib/grade";
import { useLookThumbs } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { along, Dropdown } from "./choice";
import { Lut } from "./lut";
import { Moves } from "./moves";
import { DIM, SET } from "./number";
import { Section } from "./section";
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
  ["temperature", "Temp", "linear-gradient(90deg,#4f78b8,var(--input) 50%,#c08a4e)"],
  ["tint", "Tint", "linear-gradient(90deg,#4e9a63,var(--input) 50%,#a759a0)"],
  ["saturation", "Saturation"],
  ...TONE.filter(([k]) => k === "vibrance"),
  ["density", "Density"],
];

/**
 * The Basic page: light, colour and what the footage was shot in, and a
 * look with how much of it and a LUT. Picking the input and a look is enough
 * for a good picture from a log clip. The colours the grade shifts are in a
 * band under them, when it shifts any.
 */
export function Easy(props: {
  g: Grade;
  looks: GradeLook[];
  /** The names in the LUT library. */
  luts: string[];
  still?: string;
  /** How many times the page was reset: a shift put back to no change goes with a reset too. */
  resets: number;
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
    <div className="parts grid min-w-0 flex-1 grid-cols-1 gap-x-6 gap-y-4 in-[.dock]:gap-px @4xl/colour:grid-cols-3 @4xl/colour:in-[.dock]:grid-rows-[1fr]">
      <Section name="Light">
        <Sliders {...rows} rows={LIGHT} />
      </Section>
      <Section name="Colour">
        <Sliders {...rows} rows={COLOUR} />
        <div
          className="flex h-8 items-center justify-between gap-2.5"
          {...(props.disabled && { role: "group", "aria-disabled": true })}
        >
          <span
            className={cn(
              "shrink-0 text-(length:--text-secondary) text-muted-foreground",
              props.disabled && "opacity-50",
            )}
            title={GRADE_ABOUT.input}
          >
            Shot in
          </span>
          <Dropdown
            label="Shot in"
            value={g.input}
            set={g.input !== GRADE_DEFAULTS.input}
            options={GRADE_INPUTS.map((i) => ({ value: i, name: INPUTS[i] }))}
            disabled={props.disabled}
            onPick={(input) => pick({ input: input as GradeInput })}
          />
        </div>
      </Section>
      <Section name="Look">
        {/* Wide, two rows of 64 px, the height of four sliders. */}
        <div
          role="toolbar"
          aria-label="Look"
          onKeyDown={along}
          className="grid grid-cols-[repeat(3,minmax(0,8rem))] gap-x-2 gap-y-1.5 @4xl/colour:grid-cols-3 @4xl/colour:grid-rows-[64px_64px] @4xl/colour:gap-y-0"
        >
          {(["", ...looks] as const).map((l) => {
            const on = g.look === l;
            const name = l ? LOOK_NAMES[l] : "None";
            return (
              <button
                key={l}
                type="button"
                aria-pressed={on}
                tabIndex={on ? 0 : -1}
                disabled={props.disabled}
                title={l === "" ? "No look" : on ? `${name}: click again for no look` : name}
                onClick={() => pick({ look: on ? "" : l })}
                className="group grid min-w-0 content-start gap-0.5 text-left outline-none disabled:opacity-50"
              >
                <span
                  className={cn(
                    "grid aspect-video place-items-center overflow-hidden rounded-[5px] group-hover:ring-1 group-hover:ring-input group-focus-visible:ring-2 group-focus-visible:ring-ring in-[.dock]:rounded-(--corner) @4xl/colour:aspect-auto @4xl/colour:h-10",
                    l === "" ? "bg-muted in-[.dock]:bg-(--well)" : "bg-(--viewer)",
                    on &&
                      "ring-2 ring-primary group-hover:ring-2 group-hover:ring-primary in-[.dock]:ring-offset-2 in-[.dock]:ring-offset-(--raised) in-[.dock]:forced-colors:outline-2 in-[.dock]:forced-colors:outline-solid",
                  )}
                >
                  {l === "" && <Ban className="size-4 text-muted-foreground" aria-hidden />}
                  {l && thumbs[l] && (
                    <img src={thumbs[l]} alt="" className="size-full object-cover" />
                  )}
                </span>
                <span
                  className={cn(
                    // Into the gap beside it, which a long name takes in a wide font.
                    "truncate text-(length:--text-label) [button:not(:nth-child(3n))>&]:-mr-1.5",
                    // In a dock too narrow for that, every name is centred under its picture, and a long
                    // one takes the gap on both sides.
                    "@4xl/colour:@max-[68rem]/colour:in-[.dock]:[button>&]:-mx-2.5 @4xl/colour:@max-[68rem]/colour:in-[.dock]:[button:not(:nth-child(3n))>&]:-mr-2.5 @4xl/colour:@max-[68rem]/colour:in-[.dock]:[button>&]:text-center",
                    on ? SET : DIM,
                  )}
                >
                  {name}
                </span>
              </button>
            );
          })}
        </div>
        <Slider
          label="Mix"
          name="Look mix"
          about={GRADE_ABOUT.lookMix}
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
      </Section>
      <Moves key={props.resets} {...rows} />
    </div>
  );
}
