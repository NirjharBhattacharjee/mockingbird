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
  wheels: "Hex",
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
    "rolloff",
    "saturation",
    "look",
    "lookMix",
    "lut",
    "lutMix",
    "warp",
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

export type Tab = "timeline" | View;

/**
 * The views as tabs, moved through with the arrows, with a dot on each page the grade sets
 * something on. In the dock they share its one row with the timeline, which comes first.
 */
export function ViewTabs<T extends Tab>(props: {
  view: T;
  set: (v: T) => void;
  g: Grade;
  dock?: boolean;
}) {
  const { view, dock } = props;
  const set = changed(props.g);
  const tabs = (dock ? ["timeline", ...VIEWS] : VIEWS) as readonly string[] as readonly T[];
  return (
    <div
      role="tablist"
      aria-label={dock ? "Dock" : "Colour controls"}
      className={
        dock
          ? // In a font too wide for the row the tabs scroll, and the buttons after them stay in sight.
            "flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] @max-4xl/dock:gap-0"
          : "flex flex-wrap rounded-md bg-muted p-0.5"
      }
    >
      {tabs.map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => props.set(v)}
          onKeyDown={(ev) => {
            const at = tabs.indexOf(v);
            const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[ev.key];
            if (to === undefined) return;
            ev.preventDefault();
            const next = tabs.at(to % tabs.length) as T;
            props.set(next);
            (
              ev.currentTarget.parentElement?.querySelector(
                `[data-view="${next}"]`,
              ) as HTMLElement | null
            )?.focus();
          }}
          data-view={v}
          aria-controls={dock && view === v ? "dock-page" : undefined}
          tabIndex={view === v ? 0 : -1}
          className={cn(
            "h-7 text-(length:--text-secondary) font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-(--dur-2) ease-(--ease-out) focus-visible:ring-2 focus-visible:ring-ring",
            dock
              ? "relative shrink-0 rounded-md px-2.5 ring-inset hover:text-foreground pointer-coarse:h-9 @max-4xl/dock:px-2 @max-2xl/dock:px-1.5 @max-[37rem]/dock:px-1"
              : "rounded-sm px-2 max-lg:h-9 pointer-coarse:h-9",
            view === v &&
              (dock
                ? // A light theme's muted is all but the pane's own colour.
                  "bg-[color:light-dark(var(--border),var(--muted))] text-foreground"
                : "bg-background text-foreground shadow-sm"),
            // The line between the timeline and the grading pages, in the space this leaves for it.
            v === "timeline" &&
              "mr-4 after:pointer-events-none after:absolute after:inset-y-1.5 after:-right-2.25 after:w-px after:bg-border @max-2xl/dock:mr-2 @max-2xl/dock:after:-right-1",
          )}
        >
          {v === "timeline" ? "Timeline" : VIEW_NAMES[v as View]}
          {v !== "timeline" && marked(set, v as View) && (
            <>
              <span
                data-dot
                className={cn(
                  "rounded-full bg-primary",
                  dock
                    ? "absolute top-1 right-1 size-1.25 @max-4xl/dock:top-0.5 @max-4xl/dock:right-0.5"
                    : "ml-1 inline-block size-1.5 align-middle",
                )}
                aria-hidden
              />
              <span className="sr-only">, set</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}
