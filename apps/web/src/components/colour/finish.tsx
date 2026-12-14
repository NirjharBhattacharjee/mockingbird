import { GRADE_ABOUT, type Grade } from "@mockingbird/wire";
import { type Row, Sliders } from "./tone";

/** Finishing: what's added to the picture after the grade, a group to an effect. */
const GROUPS: readonly { name: string; rows: readonly Row[] }[] = [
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
    name: "Vignette",
    rows: [
      ["vignette", "Amount"],
      ["vignetteSize", "Size"],
      ["vignetteFeather", "Feather"],
      ["vignetteRoundness", "Round"],
    ],
  },
  {
    name: "Diffusion",
    rows: [
      ["diffusion", "Amount"],
      ["diffusionRadius", "Spread"],
    ],
  },
  { name: "Sharpen", rows: [["sharpen", "Amount"]] },
];

/** The keys the Finish view's reset puts back. */
export const FINISH = GROUPS.flatMap((g) => g.rows.map(([k]) => k));

export function Finish(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap content-start gap-x-6 gap-y-3">
      {GROUPS.map((group) => (
        <div key={group.name} className="grid w-[19rem] max-w-full content-start gap-1">
          <h4
            className="text-(length:--text-label) font-medium uppercase tracking-[0.04em] text-muted-foreground"
            title={GRADE_ABOUT[group.rows[0]?.[0] ?? "grain"]}
          >
            {group.name}
          </h4>
          <Sliders {...props} label={group.name} prefix={group.name} rows={group.rows} />
        </div>
      ))}
    </div>
  );
}
