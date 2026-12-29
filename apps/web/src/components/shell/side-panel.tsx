import type { Project } from "@mockingbird/wire";
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { overlayOpen, typing } from "@/lib/keys";
import { type Layout, type SetLayout, useRefocus } from "@/lib/layout";
import {
  closeTab,
  type Kind,
  NAMES,
  openTab,
  pickNth,
  type Surface,
  shown,
  surface,
  videoShows,
  visible,
} from "@/lib/surfaces";
import { useForget, useNewChat } from "@/lib/use-chats";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { chatName, NeedsYou } from "../side-chat";
import { Button } from "../ui/button";
import { ShellIcons } from "./icons";
import { Picker } from "./picker";
import { ICONS, SurfaceBody } from "./surface";

/** An id an element can carry: a side chat's has its project's in it. */
const dom = (id: string) => id.replace(/[^\w-]/g, "-");

/**
 * The side panel (#663): full height beside the conversation, with a row of
 * tabs, a + that opens the picker, and the three icons. The tabs open but not
 * picked stay as they were, hidden, so the player keeps its place. Alt+1 to 9
 * pick a tab at 1024 px and wider.
 */
export function SidePanel(props: {
  layout: Layout;
  set: SetLayout;
  project: Project;
  state: VideoState;
  /** It's on screen: the picker's keys work only then. */
  showing: boolean;
  wide: boolean;
  className?: string;
}) {
  const { layout, set, project, wide } = props;
  const [picking, setPicking] = useState(false);
  const tabs = visible(layout, project.id);
  const current = picking ? undefined : shown(layout, project.id);
  const row = useRef<HTMLDivElement>(null);
  const now = useRef(layout);
  now.current = layout;

  const openSurface = useCallback((s: Surface) => set((l) => openTab(l, s)), [set]);
  // A side chat is a new one each time (#664); one deleted loses its tab.
  const newChat = useNewChat(project, openSurface);
  useForget(project, set);
  const open = (k: Kind) => {
    if (k === "chat") newChat();
    else openSurface(surface(k, project.id));
    setPicking(false);
  };
  const pick = (id: string) => {
    set({ picked: id, panel: true });
    setPicking(false);
  };
  // A tab closed from its own button leaves the keyboard on the one picked now.
  const selected = useCallback(
    () => row.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? null,
    [],
  );
  // So does the picker or a tab not picked going away, which leaves the pick as it was.
  useRefocus(`${layout.picked}|${picking}|${tabs.length}`, selected);
  // A tab picked past the row's edge, such as a new side chat, scrolls into sight, and again
  // once its first message names it, which widens it.
  const at = `${current?.id}\n${project.threads.map((t) => t.title).join("\n")}`;
  useEffect(() => {
    if (at) selected()?.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, at]);

  useEffect(() => {
    if (!wide) return;
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      // Option+digit types a character on a Mac (# on a UK layout), so it's left alone in a field.
      if (typing(e.target) || overlayOpen() || !/^Digit[1-9]$/.test(e.code)) return;
      const to = pickNth(now.current, Number(e.code.slice(5)) - 1, project.id);
      if (!to.picked) return;
      set(to);
      setPicking(false);
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [wide, set, project.id]);

  const go = (to?: Surface) => {
    if (!to) return;
    pick(to.id);
    requestAnimationFrame(() => document.getElementById(`side-tab-${dom(to.id)}`)?.focus());
  };
  const step = (by: number) => {
    // With the picker up nothing is picked, so the focused tab is where the arrows start.
    const at = tabs.findIndex((t) =>
      current ? t.id === current.id : document.activeElement?.id === `side-tab-${dom(t.id)}`,
    );
    go(tabs[(at + by + tabs.length) % tabs.length]);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "Home") go(tabs[0]);
    else if (e.key === "End") go(tabs.at(-1));
    else return;
    e.preventDefault();
  };

  return (
    <section
      id="review-panel"
      aria-label="Side panel"
      className={cn("min-h-0 min-w-0 flex-col bg-background", props.className)}
    >
      <div ref={row} className="flex h-14 shrink-0 items-center gap-1 border-b px-2">
        <div id="side-tabs" className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {/* Only tabs may be in a tab list, and each one's Close is beside it, so the list names them. */}
          <span
            role="tablist"
            aria-label="Tabs"
            className="sr-only"
            aria-owns={tabs.map((t) => `side-tab-${dom(t.id)}`).join(" ")}
          />
          {tabs.map((t, n) => {
            const Icon = ICONS[t.kind];
            const on = t.id === current?.id;
            const chat = t.kind === "chat" ? project.threads.find((x) => x.id === t.id) : undefined;
            const name = chat ? chatName(chat, project.threads) : NAMES[t.kind];
            return (
              <div
                key={t.id}
                className={cn(
                  "flex h-9 max-w-44 shrink-0 items-center rounded-md text-muted-foreground",
                  on ? "bg-muted text-foreground" : "hover:bg-accent",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  id={`side-tab-${dom(t.id)}`}
                  aria-selected={on}
                  aria-controls={`side-${dom(t.id)}`}
                  tabIndex={on || (!current && n === 0) ? 0 : -1}
                  title={n < 9 ? `${name} (Alt+${n + 1})` : name}
                  className="flex h-full min-w-0 items-center gap-2 rounded-md pr-1 pl-2.5 text-(length:--text-panel) outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => pick(t.id)}
                  onKeyDown={keys}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{name}</span>
                  {chat?.waiting && <NeedsYou className="-ml-1 inline-block shrink-0" />}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${name}`}
                  title={`Close ${name}`}
                  className="mr-1 grid size-6 shrink-0 place-items-center rounded opacity-60 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => set((l) => closeTab(l, t.id))}
                  onKeyDown={keys}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="aria-pressed:bg-muted"
          aria-pressed={!current}
          aria-label="Open a tab"
          title="Open a tab"
          onClick={() => setPicking((p) => !p)}
        >
          <Plus />
        </Button>
        <div className="flex-1" />
        <ShellIcons layout={layout} set={set} project={project} />
      </div>
      {!current && props.showing && (
        <Picker
          project={project}
          open={open}
          openChat={(id) => {
            openSurface(surface("chat", project.id, id));
            setPicking(false);
          }}
          back={tabs.length ? () => setPicking(false) : undefined}
        />
      )}
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`side-${dom(t.id)}`}
          aria-labelledby={`side-tab-${dom(t.id)}`}
          hidden={t.id !== current?.id}
          className="flex min-h-0 flex-1 flex-col"
        >
          {/* Colour hidden would still drive the player's picture; its unsaved moves are kept. */}
          {(t.kind !== "colour" || t.id === current?.id) && (
            <SurfaceBody
              s={t}
              state={props.state}
              project={project}
              picture={!videoShows(layout, project.id)}
              dock={layout.dock}
            />
          )}
        </div>
      ))}
    </section>
  );
}
