import { X } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef } from "react";
import {
  colourTall,
  DOCK,
  dockBounds,
  dockHeightOf,
  type Layout,
  type SetLayout,
  TABS,
  type Tab,
  useFolding,
  useRefocus,
} from "@/lib/layout";
import { cn } from "@/lib/utils";
import { Splitter } from "../shell/splitter";
import { Button } from "../ui/button";
import { Segmented } from "../ui/segmented";
import { ColourTab } from "./colour-tab";
import { ReviewTab } from "./review-tab";
import { TimelineTab } from "./timeline-tab";

const NAMES: Record<Tab, string> = { review: "Review", timeline: "Timeline", colour: "Colour" };
const BODY: Record<Tab, () => ReactNode> = {
  review: () => <ReviewTab />,
  timeline: () => <TimelineTab />,
  colour: () => <ColourTab />,
};

const shown = () => document.querySelector<HTMLElement>('button[aria-controls="dock"]');

/**
 * The dock under the conversation and the review panel, with a tab each for
 * Review, Timeline and Colour. Closed, it folds to nothing and can't be
 * tabbed into. Its top edge drags between 180 px and 70% of the window, and leaves the
 * conversation above it its least height.
 */
export function Dock(props: { layout: Layout; set: SetLayout; className?: string }) {
  const { layout, set } = props;
  const { dock: open, tab } = layout;
  const box = useRef<HTMLElement>(null);
  const height = dockHeightOf(layout);
  // Opening, shutting and the Colour tab taking its own height all ease: each changes this.
  // A drag doesn't: it changes none.
  useFolding(box, open ? (colourTall(layout) ? 2 : 1) : 0);
  // Closed from inside, the keyboard goes to the header's button that opens it again.
  useRefocus(open, shown);

  return (
    <section
      ref={box}
      id="dock"
      aria-label="Dock"
      inert={!open}
      data-open={open}
      style={{ "--dock-h": height } as CSSProperties}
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
            size={() => box.current?.offsetHeight ?? layout.dockHeight ?? DOCK.initial}
            bounds={() => dockBounds(box.current?.parentElement?.clientHeight ?? innerHeight)}
            live={(px) => box.current?.style.setProperty("--dock-h", `${px}px`)}
            commit={(px) => set({ dockHeight: px })}
            reset={() => set({ dockHeight: undefined })}
          />
          <div className="flex h-(--tabs) shrink-0 items-center gap-1 border-b px-2">
            <Segmented
              label="Dock"
              tabs={TABS}
              value={tab}
              onChange={(t) => set({ tab: t })}
              name={(t) => NAMES[t]}
              id={(t) => `dock-tab-${t}`}
              controls="dock-panel"
              title={(t, n) => `${NAMES[t]} (Alt+${n + 1})`}
            />
            {/* A tab's own actions, such as Colour's Save grade, in this row's free space. */}
            <div id="dock-actions" className="ml-auto flex min-w-0 items-center gap-2" />
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8"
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
