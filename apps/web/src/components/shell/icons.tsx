import type { Project } from "@mockingbird/wire";
import { Maximize2, Minimize2, PanelBottom, PanelRight } from "lucide-react";
import type { Layout, SetLayout } from "@/lib/layout";
import { toggleDock } from "@/lib/surfaces";
import { chatAsks } from "@/lib/use-chats";
import { NeedsYou } from "../side-chat";
import { Button } from "../ui/button";

/**
 * The three icons at the top right (#663): the side panel fills the window,
 * the dock, the side panel. Each says what it is in a tooltip and to a
 * screen reader, and shows pressed while it's on. Below 1024 px there's
 * neither dock nor room, so they're hidden. The side panel's is marked while
 * a side chat whose tab isn't open waits on an answer (#664).
 */
export function ShellIcons(props: { layout: Layout; set: SetLayout; project?: Project }) {
  const { layout, set } = props;
  const on = "aria-pressed:bg-primary/15 aria-pressed:text-primary";
  const asks = chatAsks(layout, props.project);
  return (
    <div className="flex shrink-0 items-center gap-0.5 max-lg:hidden">
      <Button
        variant="ghost"
        size="icon-sm"
        className={on}
        aria-pressed={layout.panel && layout.big}
        aria-label="Fill the window"
        title="Fill the window"
        onClick={() => set((l) => ({ big: !(l.panel && l.big), panel: true }))}
      >
        {layout.panel && layout.big ? <Minimize2 /> : <Maximize2 />}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className={on}
        aria-pressed={layout.dock}
        aria-controls="dock"
        aria-label="Dock"
        title="Dock (⌘J or Ctrl+J)"
        onClick={() => set(toggleDock)}
      >
        <PanelBottom />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className={on}
        aria-pressed={layout.panel}
        aria-controls="review-panel"
        aria-label={asks ? "Side panel, a side chat needs you" : "Side panel"}
        title="Side panel"
        onClick={() => set((l) => ({ panel: !l.panel, big: false }))}
      >
        <span className="relative flex">
          <PanelRight />
          {asks && <NeedsYou className="absolute -top-0.5 -right-0.5" />}
        </span>
      </Button>
    </div>
  );
}
