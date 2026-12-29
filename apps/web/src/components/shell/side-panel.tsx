import type { Project } from "@mockingbird/wire";
import { useCallback, useEffect, useRef } from "react";
import { useEditor } from "@/lib/editor";
import { overlayOpen, typing } from "@/lib/keys";
import { type Layout, type SetLayout, useRefocus } from "@/lib/layout";
import { type Kind, NAMES, openTab, tabsAt } from "@/lib/surfaces";
import { tabAsks, useForget } from "@/lib/use-chats";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { NeedsYou } from "../side-chat";
import { ShellIcons } from "./icons";
import { SurfaceBody } from "./surface";

/**
 * The side panel (#663): full height beside the conversation, with a row of
 * fixed tabs and the three icons. Video is there from the start, because the
 * player lives in it. The others start when they're first picked, and one
 * that's left stays as it was, hidden, with its video paused. Alt+1 to 4 pick
 * a tab at 1024 px and wider.
 */
export function SidePanel(props: {
  layout: Layout;
  set: SetLayout;
  project: Project;
  state: VideoState;
  wide: boolean;
  /** It's on screen. */
  showing: boolean;
  className?: string;
}) {
  const { layout, set, project, state, wide } = props;
  const { picked } = layout;
  const tabs = tabsAt(wide);
  const row = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set<Kind>(["video"]));
  seen.current.add(picked);
  // As Changes counts them: none while the project's folder is away.
  const changes = state.video?.away ? 0 : (state.video?.against?.length ?? 0);
  const asks = tabAsks(layout, project);

  // Out of sight, the video pauses. Play in the dock brings its tab back.
  const player = useEditor()?.player;
  const watching = props.showing && picked === "video";
  useEffect(() => {
    if (!watching) player?.current?.pause();
  }, [watching, player]);

  useForget(project);
  // What had the keyboard went out of sight with its tab: it goes to the one picked now.
  useRefocus(
    picked,
    useCallback(
      () => row.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? null,
      [],
    ),
  );

  useEffect(() => {
    if (!wide) return;
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      // Option+digit types a character on a Mac (# on a UK layout), so it's left alone in a field.
      if (typing(e.target) || overlayOpen() || !/^Digit[1-4]$/.test(e.code)) return;
      const to = tabsAt(true)[Number(e.code.slice(5)) - 1];
      if (!to) return;
      set(openTab(to));
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [wide, set]);

  const keys = (e: React.KeyboardEvent) => {
    const at = tabs.indexOf(picked);
    const to = {
      ArrowRight: tabs[(at + 1) % tabs.length],
      ArrowLeft: tabs.at(at - 1),
      Home: tabs[0],
      End: tabs.at(-1),
    }[e.key];
    if (!to) return;
    set(openTab(to));
    document.getElementById(`side-tab-${to}`)?.focus();
    e.preventDefault();
  };

  return (
    <section
      id="review-panel"
      aria-label="Side panel"
      className={cn("min-h-0 min-w-0 flex-col bg-background", props.className)}
    >
      <div ref={row} className="@container flex h-14 shrink-0 items-center gap-1 border-b px-2">
        <div
          id="side-tabs"
          role="tablist"
          aria-label="Tabs"
          // All of them fit from 360 px, in a font as wide as Linux's too; squeezed under that, they scroll.
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] @max-md:gap-0"
        >
          {tabs.map((k, n) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`side-tab-${k}`}
              aria-selected={k === picked}
              aria-controls={`side-${k}`}
              tabIndex={k === picked ? 0 : -1}
              title={wide ? `${NAMES[k]} (Alt+${n + 1})` : undefined}
              className={cn(
                "relative h-9 shrink-0 whitespace-nowrap rounded-md px-3 text-(length:--text-panel) outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-lg:h-10 pointer-coarse:h-10 @max-md:px-1.25 lg:@max-sm:text-(length:--text-secondary) lg:@max-sm:tracking-tight",
                k === picked ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-accent",
              )}
              onClick={() => set(openTab(k))}
              onKeyDown={keys}
            >
              {NAMES[k]}
              {k === "review" && changes > 0 && (
                <span className="text-muted-foreground tabular-nums"> {changes}</span>
              )}
              {k === "chat" && asks && (
                <NeedsYou className="absolute top-1 right-1 @max-md:right-0.5" />
              )}
            </button>
          ))}
        </div>
        <ShellIcons layout={layout} set={set} project={project} />
      </div>
      {tabs.map((k) => (
        <div
          key={k}
          role="tabpanel"
          id={`side-${k}`}
          aria-labelledby={`side-tab-${k}`}
          hidden={k !== picked}
          className="flex min-h-0 flex-1 flex-col"
        >
          {/* Colour hidden would still drive the player's picture; its unsaved moves are kept. */}
          {(k === picked || (k !== "colour" && seen.current.has(k))) && (
            <SurfaceBody
              kind={k}
              state={state}
              project={project}
              layout={layout}
              set={set}
              showing={props.showing && k === picked}
            />
          )}
        </div>
      ))}
    </section>
  );
}
