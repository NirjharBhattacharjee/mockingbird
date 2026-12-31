import { GRADE_ABOUT, GRADE_DEFAULTS, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { useState } from "react";
import { round } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { Section } from "./section";
import { Slider } from "./slider";
import type { Row } from "./tone";

/**
 * Finishing: what's added to the picture after the grade. Each effect's amount, and the other
 * settings of the one picked. An effect's first row is its amount.
 */
const EFFECTS: readonly { name: string; rows: readonly [Row, ...Row[]] }[] = [
  {
    name: "Grain",
    rows: [
      ["grain", "Amount"],
      ["grainSize", "Size"],
      ["grainColor", "Colour"],
    ],
  },
  {
    name: "Halation",
    rows: [
      ["halation", "Amount"],
      ["halationRadius", "Spread"],
      ["halationThreshold", "Above"],
      ["halationHue", "Hue"],
    ],
  },
  {
    name: "Bloom",
    rows: [
      ["bloom", "Amount"],
      ["bloomRadius", "Spread"],
      ["bloomThreshold", "Above"],
    ],
  },
  {
    name: "Diffusion",
    rows: [
      ["diffusion", "Amount"],
      ["diffusionRadius", "Spread"],
    ],
  },
  {
    name: "Vignette",
    rows: [
      ["vignette", "Amount"],
      ["vignetteSize", "Size"],
      ["vignetteFeather", "Feather"],
      ["vignetteRoundness", "Round"],
      ["vignetteX", "Across"],
      ["vignetteY", "Down"],
    ],
  },
  { name: "Sharpen", rows: [["sharpen", "Amount"]] },
];

/** The keys the Finish view's reset puts back. */
export const FINISH = EFFECTS.flatMap((e) => e.rows.map(([k]) => k));

export function Finish(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { g } = props;
  // Opens on the first effect the grade uses.
  const [picked, pick] = useState(
    () => EFFECTS.find(({ rows: [[k]] }) => g[k] !== GRADE_DEFAULTS[k])?.name ?? "Grain",
  );
  const effect = EFFECTS.find((e) => e.name === picked) as (typeof EFFECTS)[number];
  const [, ...rest] = effect.rows;
  const slider = (effect: string, [k, label]: Row, shown: string) => (
    <Slider
      key={k}
      label={shown}
      name={`${effect} ${label.toLowerCase()}`}
      about={GRADE_ABOUT[k]}
      range={GRADE_RANGES[k]}
      value={g[k]}
      disabled={props.disabled}
      onLive={(v) => {
        pick(effect);
        props.onLive({ [k]: round(k, v) });
      }}
      onCommit={props.onCommit}
    />
  );
  return (
    // The numbers are wider here, a spread having five places as 0.00825, in both columns alike.
    <div className="parts grid min-w-0 flex-1 content-start gap-x-6 gap-y-3 in-[.dock]:content-stretch in-[.dock]:gap-px [&_input]:w-17 @4xl/colour:grid-cols-2">
      <Section name="Effects">
        {EFFECTS.map(({ name, rows: [amount] }) => (
          // Pressing anywhere on the row picks its effect, and so does moving its slider. Tabbing
          // past doesn't, or the keyboard could never get to another effect's settings.
          <div
            key={name}
            className={cn(
              "relative -mx-2 rounded-md px-2 in-[.dock]:rounded-(--corner)",
              // The bar every picked row has; the slider's track is a step brighter to show on it.
              // The dock's own colours show without either.
              picked === name
                ? "in-[.dock]:bg-(--picked) in-[.dock]:before:hidden in-[.dock]:[&_[role=slider]>span:first-child]:bg-(--groove) bg-muted before:absolute before:inset-y-1.5 before:left-0 before:w-0.75 before:rounded-full before:bg-primary [&_[role=slider]>span:first-child]:bg-input [&>div>span:first-child]:text-foreground [&_input]:text-foreground"
                : "hover:bg-muted/50 in-[.dock]:hover:bg-(--picked)/50",
            )}
            onPointerDown={() => pick(name)}
          >
            {/* Under the slider and its number, which are positioned and come after it. */}
            <button
              type="button"
              aria-label={`${name} settings`}
              aria-pressed={picked === name}
              onClick={() => pick(name)}
              className="absolute inset-0 cursor-pointer rounded-md in-[.dock]:rounded-(--corner) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
            {slider(name, amount, name)}
          </div>
        ))}
      </Section>
      <Section name={picked}>
        {rest.map((row) => slider(picked, row, row[1]))}
        {!rest.length && (
          <p className="flex h-8 items-center text-(length:--text-label) text-muted-foreground">
            Nothing else to set.
          </p>
        )}
      </Section>
    </div>
  );
}
