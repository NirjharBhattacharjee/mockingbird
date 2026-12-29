import type { Project, Thread } from "@mockingbird/wire";
import { ChevronDown, MessagesSquare, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { type Layout, type SetLayout, useRefocus } from "@/lib/layout";
import { keepChat } from "@/lib/surfaces";
import { chatOf, chatsOf, useNewChat } from "@/lib/use-chats";
import { AgentLogo } from "../agent-logo";
import { Confirm, failed } from "../confirm";
import { Empty } from "../conversation";
import { chatName, NeedsYou, SideChat } from "../side-chat";
import { useStaying } from "../staying";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

const USAGE =
  "Each side chat has its own copy of the edit and its own agent session, so several running at once use your plan faster.";

/**
 * The Side chat tab: every side chat of the project (#664), one at a time.
 * Its name is a menu of them all, where one is picked or deleted, and New
 * chat starts another.
 */
export function ChatTab(props: {
  project: Project;
  layout: Layout;
  set: SetLayout;
  /** The tab is on screen. */
  showing: boolean;
}) {
  const { project, layout, set, showing } = props;
  const w = useWorkspace();
  const chats = chatsOf(project);
  const chat = chatOf(layout, project);
  const row = useRef<HTMLDivElement>(null);
  // It can take a while. Whoever has gone to another tab since stays there, and finds it here.
  const newChat = useNewChat(
    project,
    useCallback((id: string) => set((l) => keepChat(l, project.id, id)), [set, project.id]),
  );
  // The latest shows until one is picked, and then stays when another one answers. Out of sight
  // nothing is kept: it would write over what another window shows.
  const id = chat?.id;
  useEffect(() => {
    if (showing && id && layout.chats[project.id] !== id) set((l) => keepChat(l, project.id, id));
  }, [set, showing, id, layout.chats, project.id]);
  const [doomed, setDoomed] = useState<Thread>();
  // Asked once the menu has shut and given the keyboard back to its button, which is then where
  // it goes when the dialog shuts.
  const next = useRef<Thread>(undefined);
  // The chat that had the keyboard was deleted, here or in another window: it goes to the row's
  // first button, the menu or, with no chat left, New chat.
  const first = useCallback(() => row.current?.querySelector("button") ?? null, []);
  useRefocus(id, first);
  // The same once the dialog has shut, when the server took the menu's button away before it did.
  useEffect(() => {
    if (!doomed) return;
    return () => {
      setTimeout(() => document.activeElement === document.body && first()?.focus());
    };
  }, [doomed, first]);
  const staying = useStaying(doomed?.id, "delete");
  // The dot on the tab is another chat's: it's in the menu.
  const other = chats.some((t) => t.waiting && t.id !== id);
  const add = (alone?: boolean) => (
    <Button
      variant={alone ? "default" : "ghost"}
      size="sm"
      className="ml-auto px-2 max-lg:h-10 pointer-coarse:h-10"
      disabled={w.link !== "up"}
      // A double click's second click makes nothing: it made two side chats (#954).
      onClick={(e) => e.detail < 2 && newChat()}
    >
      <Plus /> New chat
    </Button>
  );
  const agent = (t: Thread) => w.state.agents.find((a) => a.id === t.agent)?.name ?? t.agent;

  return (
    <>
      {chat ? (
        <>
          <div ref={row} data-chats className="flex shrink-0 items-center gap-2 border-b px-2 py-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-w-0 shrink px-2 max-lg:h-10 pointer-coarse:h-10"
                  aria-label={`Side chat: ${chatName(chat, chats)}${other ? ", another one needs you" : ""}`}
                >
                  <span className="truncate">{chatName(chat, chats)}</span>
                  {other && (
                    <span
                      data-other
                      className="size-1.5 shrink-0 rounded-full bg-warning"
                      aria-hidden
                    />
                  )}
                  <ChevronDown className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-80"
                onCloseAutoFocus={() => {
                  if (next.current) setDoomed(next.current);
                  next.current = undefined;
                }}
              >
                <DropdownMenuRadioGroup
                  value={chat.id}
                  onValueChange={(to) => set((l) => keepChat(l, project.id, to))}
                >
                  {chats.map((t) => (
                    <div key={t.id} className="flex items-center">
                      <DropdownMenuRadioItem
                        value={t.id}
                        className="min-w-0 flex-1 max-lg:min-h-10"
                      >
                        <AgentLogo id={t.agent} name={agent(t)} />{" "}
                        <span className="truncate">{chatName(t, chats)}</span>
                        {t.waiting && <NeedsYou className="inline-block shrink-0" />}
                      </DropdownMenuRadioItem>
                      <DropdownMenuItem
                        aria-label={`Delete ${chatName(t, chats)}`}
                        title="Delete"
                        className="shrink-0 max-lg:min-h-10 max-lg:min-w-10 max-lg:justify-center pointer-coarse:min-w-11 pointer-coarse:justify-center"
                        onSelect={() => {
                          next.current = t;
                        }}
                      >
                        <Trash2 aria-hidden />
                      </DropdownMenuItem>
                    </div>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs text-muted-foreground">{USAGE}</p>
              </DropdownMenuContent>
            </DropdownMenu>
            {add()}
          </div>
          <SideChat key={chat.id} thread={chat} project={project} />
        </>
      ) : (
        <Empty icon={<MessagesSquare />} title="No side chats yet" text={USAGE}>
          <div ref={row} data-chats>
            {add(true)}
          </div>
        </Empty>
      )}
      <Confirm
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(undefined)}
        title={`Delete ${chatName(doomed, chats)}?`}
        action="Delete"
        danger
        more={staying.list}
        wait={!staying.asked}
        onConfirm={async () => (doomed ? failed(() => w.t.deleteThread(doomed.id)) : undefined)}
      >
        Its messages and its copy of the edit are deleted for good. The video and the other chats
        stay.
      </Confirm>
    </>
  );
}
