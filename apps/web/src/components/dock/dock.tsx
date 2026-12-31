import { RotateCw, X } from "lucide-react";
import { type CSSProperties, useRef, useState } from "react";
import { storedView, storeView } from "@/lib/colour-view";
import { useEditor } from "@/lib/editor";
import { useGrading } from "@/lib/grade-draft";
import {
  DOCK,
  dockBounds,
  type Layout,
  type SetLayout,
  useFolding,
  useRefocus,
} from "@/lib/layout";
import { showVideo, toggleDock, videoShows } from "@/lib/surfaces";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { PLAIN } from "../colour/choice";
import { ICON, SaveGrade } from "../colour/save";
import { pageOf, type Tab, VIEW_NAMES, type View, ViewTabs } from "../colour/views";
import { Splitter } from "../shell/splitter";
import { Button } from "../ui/button";
import { EditorTimeline } from "../video/panel";
import { Shortcuts } from "../video/shortcuts";
import { WhichVideo } from "../video/timeline";
import { GradingPages } from "./colour-tab";

const toggle = () => document.querySelector<HTMLElement>('button[aria-controls="dock"]');

/**
 * The dock under the conversation and the side panel (#663): the timeline,
 * and the grading pages with the same clips over them, as tabs in its one
 * row. The player and the graded picture are the side panel's. Closed, it
 * folds to nothing and can't be tabbed into. Its top edge drags between 180
 * px and 70% of the window, and leaves the conversation above it its least
 * height.
 */
export function Dock(props: {
  layout: Layout;
  set: SetLayout;
  state: VideoState;
  className?: string;
}) {
  const { layout, set } = props;
  const open = layout.dock;
  const box = useRef<HTMLElement>(null);
  // Opening and shutting ease; a drag doesn't.
  useFolding(box, open);
  // Closed from inside, the keyboard goes to the button that opens it again.
  useRefocus(open, toggle);

  return (
    <section
      ref={box}
      id="dock"
      aria-label="Dock"
      inert={!open}
      data-open={open}
      style={{ "--dock-h": `${layout.dockHeight ?? DOCK.initial}px` } as CSSProperties}
      className={cn(
        "dock relative flex min-h-0 flex-col rounded-t-[10px] border-(--seam)! bg-sidebar",
        props.className,
      )}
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
          <Panel layout={layout} set={set} state={props.state} />
        </>
      )}
    </section>
  );
}

function Panel(props: { layout: Layout; set: SetLayout; state: VideoState }) {
  const { layout, set } = props;
  const e = useEditor();
  const s = useGrading(e);
  // The grading page used last, which opens again (`lib/colour-view.ts`).
  const [page, setPage] = useState<View>(() => pageOf(storedView()));
  const view: Tab = layout.docked === "timeline" ? "timeline" : page;
  // Where the grading page puts its own buttons and Save grade.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Under the row: the agent's question about a grade not saved yet.
  const [asks, setAsks] = useState<HTMLElement | null>(null);
  const pick = (v: Tab) => {
    if (v === "timeline") return set({ docked: v });
    storeView(v);
    setPage(v);
    // A grade is judged by the picture, which is in the Video tab.
    set((l) => ({ docked: "colour", ...showVideo(l) }));
  };
  const onPlay =
    e?.play &&
    (() => {
      if (e.player.current?.paused !== false) set(showVideo);
      e.play?.();
    });

  return (
    <div
      id="dock-panel"
      className="parts @container/dock flex min-h-0 flex-1 flex-col rounded-t-[inherit]"
    >
      {/* Its shadow falls on what's under it alone, not on the page over the dock. */}
      <header className="relative z-40 flex min-h-9.5 shrink-0 items-center gap-1 rounded-t-[inherit] bg-sidebar pr-3 shadow-(--lit) after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:shadow-(--cast) after:[clip-path:inset(0_0_-2rem)] pointer-coarse:min-h-11 @max-2xl/dock:gap-0.5 @max-2xl/dock:pr-2">
        <ViewTabs view={view} set={pick} g={s.g} dock />
        <span className="flex-1" />
        {view === "timeline" ? (
          e && (
            <>
              <SaveGrade e={e} s={s} dock={{ asks, timeline: true }} />
              <WhichVideo video={e.video} tl={e.tl} hand={e.hand} dock />
              {!!e.tl?.length && <Shortcuts />}
            </>
          )
        ) : (
          <div ref={setSlot} id="dock-actions" className="contents" />
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className={ICON}
          aria-label="Close the dock"
          title="Close the dock (⌘J or Ctrl+J)"
          onClick={() => {
            // To the dock's icon first, so nothing else takes the keyboard.
            toggle()?.focus();
            set(toggleDock);
          }}
        >
          <X />
        </Button>
      </header>
      <div ref={setAsks} className="contents" />
      {!e && props.state.error ? (
        <div
          id="dock-page"
          role="tabpanel"
          aria-label={view === "timeline" ? "Timeline" : VIEW_NAMES[view]}
          className="raised flex min-h-0 flex-1 items-center justify-center gap-3 p-4 text-(length:--text-panel) text-muted-foreground"
        >
          <p>The video couldn't be loaded.</p>
          <Button variant="outline" size="sm" className={PLAIN} onClick={props.state.reload}>
            <RotateCw /> Try again
          </Button>
        </div>
      ) : view !== "timeline" ? (
        <GradingPages
          e={e}
          s={s}
          view={view}
          setView={pick}
          dock={{ slot, asks, onPlay, onClip: () => set(showVideo) }}
        />
      ) : (
        <div
          id="dock-page"
          role="tabpanel"
          aria-label="Timeline"
          className="raised isolate flex min-h-0 flex-1 flex-col"
        >
          {e ? (
            <EditorTimeline dock onPlay={onPlay} trouble={!videoShows(layout)} />
          ) : (
            <div aria-hidden className="skeleton mt-14 ml-(--track-w) h-13" />
          )}
        </div>
      )}
    </div>
  );
}
