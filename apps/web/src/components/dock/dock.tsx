import { X } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { DOCK, type Layout, type SetLayout, TABS, type Tab, useFolding } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { Splitter } from "../shell/splitter";
import { Button } from "../ui/button";
import { ColourTab } from "./colour-tab";
import { ReviewTab } from "./review-tab";
import { TimelineTab } from "./timeline-tab";

const NAMES: Record<Tab, string> = { review: "Review", timeline: "Timeline", colour: "Colour" };
const BODY: Record<Tab, () => ReactNode> = {
  review: () => <ReviewTab />,
  timeline: () => <TimelineTab />,
  colour: () => <ColourTab />,
};

/** The window's height share the dock may take, in px. */
const most = () => innerHeight * DOCK.max;

/**
 * The dock under the conversation and the review panel, with a tab each for
 * Review, Timeline and Colour. Closed, it folds to nothing and can't be
 * tabbed into. Its top edge drags between 180 px and 70% of the window.
 */
export function Dock(props: { layout: Layout; set: SetLayout; className?: string }) {
  const { layout, set } = props;
  const { dock: open, tab } = layout;
  const box = useRef<HTMLElement>(null);
  useFolding(box, open);
  const go = (to: number) => {
    const next = TABS[(TABS.indexOf(tab) + to + TABS.length) % TABS.length];
    set({ tab: next });
    document.getElementById(`dock-tab-${next}`)?.focus();
  };

  return (
    <section
      ref={box}
      id="dock"
      aria-label="Dock"
      inert={!open}
      data-open={open}
      style={{ "--dock-h": `${layout.dockHeight}px` } as CSSProperties}
      className={cn("dock relative flex min-h-0 flex-col bg-sidebar", props.className)}
    >
      {open && (
        <>
          <Splitter
            label="Resize the dock"
            axis="y"
            grow={-1}
            controls="dock"
            className="absolute inset-x-0 -top-1"
            size={() => box.current?.offsetHeight ?? layout.dockHeight}
            bounds={() => [DOCK.min, most()]}
            live={(px) => box.current?.style.setProperty("--dock-h", `${px}px`)}
            commit={(px) => set({ dockHeight: px })}
            reset={() => set({ dockHeight: DOCK.initial })}
          />
          <div className="flex h-(--tabs) shrink-0 items-center gap-1 border-b px-2">
            <div
              role="tablist"
              aria-label="Dock"
              className="flex h-full items-stretch gap-1"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") go(1);
                else if (e.key === "ArrowLeft") go(-1);
                else return;
                e.preventDefault();
              }}
            >
              {TABS.map((t, n) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  id={`dock-tab-${t}`}
                  aria-selected={tab === t}
                  aria-controls="dock-panel"
                  tabIndex={tab === t ? 0 : -1}
                  title={`${NAMES[t]} (Alt+${n + 1})`}
                  className="dock-tab"
                  onClick={() => set({ tab: t })}
                >
                  {NAMES[t]}
                </button>
              ))}
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto size-7"
              aria-label="Close the dock"
              title="Close the dock (⌘J or Ctrl+J)"
              onClick={() => set({ dock: false })}
            >
              <X />
            </Button>
          </div>
          <div
            role="tabpanel"
            id="dock-panel"
            aria-labelledby={`dock-tab-${tab}`}
            className="min-h-0 flex-1 overflow-auto p-(--pad) text-(length:--text-panel)"
          >
            {BODY[tab]()}
          </div>
        </>
      )}
    </section>
  );
}
