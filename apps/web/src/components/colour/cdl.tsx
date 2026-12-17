import { GRADE_ABOUT, GRADE_RANGES, type Grade, type GradeNumber } from "@mockingbird/wire";
import { cn } from "@/lib/utils";
import { NumberField } from "./number";

const ROWS = [
  ["Slope", "cdlSlope"],
  ["Offset", "cdlOffset"],
  ["Power", "cdlPower"],
] as const;
const CHANNELS = [
  ["R", "red", "text-[#ff6b6b]"],
  ["G", "green", "text-[#5be37d]"],
  ["B", "blue", "text-[#6aa2ff]"],
] as const;

/** The keys the CDL view's reset puts back. */
export const CDL: GradeNumber[] = [
  ...ROWS.flatMap(([, k]) => CHANNELS.map(([c]) => `${k}${c}` as GradeNumber)),
  "cdlSat",
];

/** The numbers of an ASC CDL, the grade other tools and cameras pass round: slope, offset, power and saturation. */
export function Cdl(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const put = (k: GradeNumber, v: number) => {
    props.onLive({ [k]: v });
    props.onCommit();
  };
  const field = (k: GradeNumber, label: string, className?: string) => {
    const r = GRADE_RANGES[k];
    return (
      <NumberField
        label={label}
        value={props.g[k]}
        min={r.min}
        max={r.max}
        step={(r.max - r.min) / 200}
        disabled={props.disabled}
        className={cn("w-16", className)}
        onCommit={(v) => put(k, v)}
      />
    );
  };
  return (
    <section className="grid w-fit content-start gap-2" aria-label="CDL">
      <div className="grid grid-cols-[4rem_repeat(3,auto)] items-center gap-x-3 gap-y-1">
        <h4 className="text-(length:--text-label) font-medium text-muted-foreground">CDL</h4>
        {CHANNELS.map(([c, name, colour]) => (
          <span
            key={c}
            className={cn("text-center text-(length:--text-label) font-semibold", colour)}
            aria-hidden
          >
            {name}
          </span>
        ))}
        {ROWS.map(([name, k]) => (
          <div key={k} className="contents">
            <span
              className="text-(length:--text-label) font-medium text-muted-foreground"
              title={GRADE_ABOUT[`${k}R`]}
            >
              {name}
            </span>
            {CHANNELS.map(([c, channel]) =>
              field(`${k}${c}`, `CDL ${name.toLowerCase()} ${channel}`),
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <span
          className="w-16 text-(length:--text-label) font-medium text-muted-foreground"
          title={GRADE_ABOUT.cdlSat}
        >
          Saturation
        </span>
        {field("cdlSat", "CDL saturation")}
      </div>
    </section>
  );
}
