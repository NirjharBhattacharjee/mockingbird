import { GRADE_ABOUT, GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
import { round } from "@/lib/grade";
import { Slider } from "./slider";

/** A setting, the name it's shown under, and a gradient to draw its track in. */
export type Row = readonly [key: GradeNumber, label: string, track?: string];

/** A column of sliders, each with what its setting does in its tooltip. */
export function Sliders(props: {
  rows: readonly Row[];
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid min-w-0 content-start">
      {props.rows.map(([k, label, track]) => (
        <Slider
          key={k}
          label={label}
          about={GRADE_ABOUT[k]}
          range={travel(k, props.g[k])}
          value={props.g[k]}
          track={track}
          disabled={props.disabled}
          onLive={(v) => props.onLive({ [k]: round(k, v) })}
          onCommit={props.onCommit}
        />
      ))}
    </div>
  );
}

/** Temp's and Tint's sliders run to 100, and further only to show a value past it, as a big `cast` leaves. */
function travel(k: GradeNumber, v: number) {
  if (k !== "temperature" && k !== "tint") return GRADE_RANGES[k];
  const most = Math.max(100, Math.ceil(Math.abs(v)));
  return { min: -most, max: most, default: 0 };
}

/** The tone settings, in the order a picture is read: its brightest and darkest, then vibrance. */
export const TONE: readonly Row[] = [
  ["highlights", "Highlights"],
  ["whites", "Whites"],
  ["shadows", "Shadows"],
  ["blacks", "Blacks"],
  ["vibrance", "Vibrance"],
];
