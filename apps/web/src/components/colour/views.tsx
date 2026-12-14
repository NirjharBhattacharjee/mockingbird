import type { Grade } from "@mockingbird/wire";
import { WHEELS } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { CDL } from "./cdl";
import { FINISH } from "./finish";
import { SECONDARY_KEYS } from "./secondary";
import { TONE } from "./tone";
import { ZONES } from "./zones";

export const VIEWS = [
  "basic",
  "tone",
  "wheels",
  "zones",
  "curves",
  "secondary",
  "cdl",
  "finish",
  "match",
] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = {
  basic: "Basic",
  tone: "Tone",
  wheels: "Wheels",
  zones: "Zones",
  curves: "Curves",
  secondary: "Secondary",
  cdl: "CDL",
  finish: "Finish",
  match: "Match",
};
/** What each view's reset puts back. The input stays: it's what the footage is, not a choice of look. */
export const GROUPS: Record<Exclude<View, "match">, (keyof Grade)[]> = {
  basic: [
    "exposure",
    "contrast",
    "temperature",
    "tint",
    "saturation",
    "look",
    "lookMix",
    "lut",
    "lutMix",
  ],
  tone: TONE.map(([k]) => k),
  wheels: WHEELS.flatMap((w) => (["R", "G", "B", "M"] as const).map((c) => `${w}${c}` as const)),
  zones: [...ZONES],
  curves: ["curve", "curveR", "curveG", "curveB"],
  secondary: SECONDARY_KEYS,
  cdl: CDL,
  finish: FINISH,
};

/** The views as tabs, moved through with the arrows. */
export function ViewTabs(props: { view: View; set: (v: View) => void }) {
  const { view } = props;
  return (
    <div
      role="tablist"
      aria-label="Colour controls"
      className="flex flex-wrap rounded-md bg-muted p-0.5"
    >
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => props.set(v)}
          onKeyDown={(ev) => {
            const by = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            const next = VIEWS[(VIEWS.indexOf(v) + by + VIEWS.length) % VIEWS.length] as View;
            props.set(next);
            (
              ev.currentTarget.parentElement?.querySelector(
                `[data-view="${next}"]`,
              ) as HTMLElement | null
            )?.focus();
          }}
          data-view={v}
          tabIndex={view === v ? 0 : -1}
          className={cn(
            "h-6 rounded-sm px-2 text-(length:--text-secondary) font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-(--dur-2) ease-(--ease-out) focus-visible:ring-2 focus-visible:ring-ring",
            view === v && "bg-background text-foreground shadow-sm",
          )}
        >
          {VIEW_NAMES[v]}
        </button>
      ))}
    </div>
  );
}
