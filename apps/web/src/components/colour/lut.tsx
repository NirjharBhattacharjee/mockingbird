import { GRADE_ABOUT, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { cn } from "@/lib/utils";
import { Dropdown } from "./choice";
import { DIM, NumberField, SET } from "./number";

/**
 * A LUT from the library: the ones imported, and the ones a match made. One the clip has that
 * the list doesn't (the list is still on its way, or it was removed) stays in it, so the clip's
 * grade is never shown as another. How much of it is beside it once there is one.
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
    <div
      className={cn(
        "grid h-8 items-center gap-2.5",
        g.lut === "" ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-[auto_minmax(0,1fr)_auto]",
      )}
      {...(props.disabled && { role: "group", "aria-disabled": true })}
    >
      <span
        className={cn(
          "text-(length:--text-secondary) text-muted-foreground",
          props.disabled && "opacity-50",
        )}
        title={GRADE_ABOUT.lut}
      >
        LUT
      </span>
      <Dropdown
        label="LUT"
        value={g.lut}
        set={g.lut !== ""}
        disabled={props.disabled}
        options={[
          { value: "", name: names.length ? "None" : "None in the library" },
          ...names.map((n) => ({ value: n, name: n })),
        ]}
        onPick={(lut) => {
          props.onLive({ lut });
          props.onCommit();
        }}
      />
      {g.lut !== "" && (
        <span title={`LUT mix, ${GRADE_ABOUT.lutMix}`}>
          <NumberField
            label="LUT mix"
            value={g.lutMix}
            min={range.min}
            max={range.max}
            step={(range.max - range.min) / 100}
            disabled={props.disabled}
            className={g.lutMix === range.default ? DIM : SET}
            onCommit={(v) => {
              props.onLive({ lutMix: v });
              props.onCommit();
            }}
          />
        </span>
      )}
    </div>
  );
}
