import { GRADE_ABOUT, GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
import { round } from "@/lib/grade";
import { Slider } from "./slider";

/** A setting, the name it's shown under, and a gradient to draw its track in. */
export type Row = readonly [key: GradeNumber, label: string, track?: string];

/** A column of sliders, each with what its setting does in its tooltip. */
export function Sliders(props: {
  label: string;
  /** Said before each slider's own name, to tell it from others of the same. */
  prefix?: string;
  rows: readonly Row[];
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    <section className="grid min-w-0 content-start gap-0.5" aria-label={props.label}>
      {props.rows.map(([k, label, track]) => (
        <Slider
          key={k}
          label={label}
          name={props.prefix ? `${props.prefix} ${label.toLowerCase()}` : label}
          about={GRADE_ABOUT[k]}
          range={GRADE_RANGES[k]}
          value={props.g[k]}
          track={track}
          disabled={props.disabled}
          onLive={(v) => props.onLive({ [k]: round(k, v) })}
          onCommit={props.onCommit}
        />
      ))}
    </section>
  );
}

/** The tone settings, in the order a picture is read: its brightest and darkest, then vibrance. */
export const TONE: readonly Row[] = [
  ["highlights", "Highlights"],
  ["whites", "Whites"],
  ["shadows", "Shadows"],
  ["blacks", "Blacks"],
  ["vibrance", "Vibrance", "linear-gradient(90deg,#8a8a8a,#e8e8e8 40%,#ff5d7a 70%,#ffd24b)"],
];
