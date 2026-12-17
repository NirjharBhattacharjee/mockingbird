import type { Grade } from "@mockingbird/wire";
import { changed, WHEELS } from "@/lib/grade";
import { cn } from "@/lib/utils";
import { CDL } from "./cdl";
import { FINISH } from "./finish";
import { SECONDARY_KEYS } from "./secondary";
import { TONE } from "./tone";
import { ZONES } from "./zones";

export const VIEWS = ["basic", "wheels", "curves", "finish", "match"] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = {
  basic: "Basic",
  wheels: "Wheels",
  curves: "Curves",
  finish: "Finish",
  match: "Match",
};
/** Where each of the nine pages before #665 went, for the page saved as the one used last. */
const MOVED: Record<string, View> = {
  tone: "basic",
  zones: "wheels",
  cdl: "wheels",
  secondary: "curves",
};
/** The page to open on for `saved`, the one used last: Basic when it's none. */
export const pageOf = (saved?: string): View =>
  (VIEWS as readonly string[]).includes(saved ?? "")
    ? (saved as View)
    : (MOVED[saved ?? ""] ?? "basic");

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
    ...TONE.map(([k]) => k),
  ],
  wheels: [
    ...WHEELS.flatMap((w) => (["R", "G", "B", "M"] as const).map((c) => `${w}${c}` as const)),
    ...ZONES,
    ...CDL,
  ],
  curves: ["curve", "curveR", "curveG", "curveB", ...SECONDARY_KEYS],
  finish: FINISH,
};

/** Whether `g` sets anything on page `v`: its tab has a dot. Basic counts the input too. */
const marked = (set: Partial<Grade>, v: View) =>
  v !== "match" &&
  [...GROUPS[v], ...(v === "basic" ? (["input"] as const) : [])].some((k) => k in set);

/** The views as tabs, moved through with the arrows, with a dot on each page the grade sets something on. */
export function ViewTabs(props: { view: View; set: (v: View) => void; g: Grade }) {
  const { view } = props;
  const set = changed(props.g);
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
            "h-7 rounded-sm px-2 text-(length:--text-secondary) font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-(--dur-2) ease-(--ease-out) focus-visible:ring-2 focus-visible:ring-ring",
            view === v && "bg-background text-foreground shadow-sm",
          )}
        >
          {VIEW_NAMES[v]}
          {marked(set, v) && (
            <span
              data-dot
              className="ml-1 inline-block size-1.5 rounded-full bg-primary align-middle"
              aria-hidden
            />
          )}
          {marked(set, v) && <span className="sr-only">, set</span>}
        </button>
      ))}
    </div>
  );
}
