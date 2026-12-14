import { GRADE_ABOUT, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { NumberField } from "./number";

/**
 * A LUT from the library: the ones imported, and the ones a match made. One the clip has that
 * the list doesn't (the list is still on its way, or it was removed) stays in it, so the clip's
 * grade is never shown as another.
 */
export function Lut(props: {
  g: Grade;
  luts: string[];
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { g } = props;
  const range = GRADE_RANGES.lutMix;
  const names = g.lut && !props.luts.includes(g.lut) ? [g.lut, ...props.luts] : props.luts;
  return (
    <label className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
      <span
        className="truncate text-(length:--text-label) font-medium uppercase tracking-[0.04em] text-muted-foreground"
        title={GRADE_ABOUT.lut}
      >
        LUT
      </span>
      <select
        aria-label="LUT"
        value={g.lut}
        disabled={props.disabled}
        onChange={(e) => {
          props.onLive({ lut: e.target.value });
          props.onCommit();
        }}
        className="h-7 min-w-0 rounded-md border border-input bg-background px-1.5 text-(length:--text-secondary) outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <option value="">{names.length ? "None" : "None in the library"}</option>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <NumberField
        label="LUT mix"
        value={g.lutMix}
        min={range.min}
        max={range.max}
        step={(range.max - range.min) / 100}
        disabled={props.disabled || g.lut === ""}
        onCommit={(v) => {
          props.onLive({ lutMix: v });
          props.onCommit();
        }}
      />
    </label>
  );
}
