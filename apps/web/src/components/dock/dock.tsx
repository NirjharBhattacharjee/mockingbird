import type { Project } from "@mockingbird/wire";
import { Check, ChevronDown, X } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import {
  colourTall,
  DOCK,
  dockBounds,
  dockHeightOf,
  type Layout,
  type SetLayout,
  useFolding,
  useRefocus,
} from "@/lib/layout";
import {
  KINDS,
  type Kind,
  NAMES,
  type Surface,
  surface,
  toDock,
  toggleDock,
  videoShows,
  visible,
} from "@/lib/surfaces";
import { useNewChat } from "@/lib/use-chats";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Actions } from "../shell/actions";
import { Splitter } from "../shell/splitter";
import { ICONS, SurfaceBody } from "../shell/surface";
import { chatName } from "../side-chat";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

const shown = () => document.querySelector<HTMLElement>('button[aria-controls="dock"]');

/**
 * The dock under the conversation and the side panel (#663). It shows one
 * thing at a time, picked from the menu in its corner, and what it shows
 * leaves the side panel. Closed, it folds to nothing and can't be tabbed
 * into. Its top edge drags between 180 px and 70% of the window, and leaves
 * the conversation above it its least height.
 */
export function Dock(props: {
  layout: Layout;
  set: SetLayout;
  project: Project;
  state: VideoState;
  className?: string;
}) {
  const { layout, set, project } = props;
  const { docked } = layout;
  // A side chat is its own project's: in another, the dock shuts and the chat waits as a tab there.
  const elsewhere = docked.kind === "chat" && docked.project !== project.id;
  const open = layout.dock && !elsewhere;
  const box = useRef<HTMLElement>(null);
  // Where a tab's own actions go, such as Colour's Save grade.
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const height = dockHeightOf(layout);
  const Icon = ICONS[docked.kind];
  // New side chat in the menu makes one (#664) and shows it here.
  const newChat = useNewChat(
    project,
    useCallback((s: Surface) => set((l) => toDock(l, s)), [set]),
  );
  const chat = (id: string) => project.threads.find((t) => t.id === id);
  const name =
    docked.kind === "chat" ? chatName(chat(docked.id), project.threads) : NAMES[docked.kind];
  // The project's side chats open in a tab, and the one here, to move between the two.
  const chats = [...visible(layout, project.id), docked].filter(
    (t, n, all) => t.kind === "chat" && t.project === project.id && all.indexOf(t) === n,
  );
  const items = KINDS.flatMap((kind): { s?: Surface; kind: Kind; label: string }[] =>
    kind === "chat"
      ? [
          ...chats.map((s) => ({ s, kind, label: chatName(chat(s.id), project.threads) })),
          { kind, label: "New side chat" },
        ]
      : [{ s: surface(kind), kind, label: NAMES[kind] }],
  );
  // Opening, shutting and the Colour tab taking its own height all ease: each changes this.
  // A drag doesn't: it changes none.
  useFolding(box, open ? (colourTall(layout) ? 2 : 1) : 0);
  // Closed from inside, the keyboard goes to the button that opens it again.
  useRefocus(open, shown);
  // The dock forgets it too, open or shut: kept there, ⌘J here would open it only to shut it.
  useEffect(() => {
    if (!elsewhere) return;
    set((l) => ({
      docked: surface("colour"),
      ...(l.dock && { dock: false, tabs: toggleDock(l).tabs }),
    }));
  }, [elsewhere, set]);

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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  id="dock-menu"
                  variant="ghost"
                  size="sm"
                  className="bg-muted"
                  title="What the dock shows"
                >
                  <Icon aria-hidden />
                  {name}
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" aria-label="Show in the dock">
                {items.map(({ s, kind, label }) => {
                  const KindIcon = ICONS[kind];
                  return (
                    <DropdownMenuItem
                      key={s?.id ?? "new"}
                      onSelect={() => (s ? set((l) => toDock(l, s)) : newChat())}
                    >
                      <KindIcon aria-hidden />
                      {label}
                      {s?.id === docked.id && <Check className="ml-auto" aria-label="Showing" />}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
            {/* A tab's own actions, such as Colour's Save grade, in this row's free space. */}
            <div
              ref={setActions}
              id="dock-actions"
              className="ml-auto flex min-w-0 items-center gap-2"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-8"
              aria-label="Close the dock"
              title="Close the dock (⌘J or Ctrl+J)"
              onClick={() => {
                // To the dock's icon first, so the tab its thing comes back as doesn't take it.
                shown()?.focus();
                set(toggleDock);
              }}
            >
              <X />
            </Button>
          </div>
          <div id="dock-panel" className="flex min-h-0 flex-1 flex-col">
            <Actions value={actions}>
              <SurfaceBody
                s={docked}
                dock
                state={props.state}
                project={project}
                picture={!videoShows(layout, project.id, true)}
              />
            </Actions>
          </div>
        </>
      )}
    </section>
  );
}
