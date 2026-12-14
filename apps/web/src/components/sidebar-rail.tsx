import { Archive, Bot, FolderOpen, MessagesSquare, Plus, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { Brand } from "./brand";
import { NeedsYou } from "./side-chat";
import { Button } from "./ui/button";

export const FOLD = "(⌘B or Ctrl+B)";

/** The folded list: the bird, which unfolds it, the two ways to start, the side chat, and at the foot Settled, Agents and Settings. */
export function Rail(props: {
  onRail?: () => void;
  off: boolean;
  /** The side chat waits on an answer. */
  sideAsks?: boolean;
  onProject: () => void;
  onFolder: () => void;
  onChat: () => void;
  onSettled: () => void;
  onAgents: () => void;
  onSettings: () => void;
}) {
  const icon = (
    label: string,
    onClick: (() => void) | undefined,
    child: ReactNode,
    off = false,
  ) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={off}
      onClick={onClick}
    >
      {child}
    </Button>
  );
  return (
    <nav aria-label="List" className="flex h-full flex-col items-center gap-1 bg-dock py-2">
      <Button
        variant="ghost"
        size="icon"
        className="mb-1"
        aria-label="Unfold the list"
        title={`Unfold the list ${FOLD}`}
        onClick={props.onRail}
      >
        <Brand bird />
      </Button>
      {icon("New project", props.onProject, <Plus />, props.off)}
      {icon("Open a folder", props.onFolder, <FolderOpen />, props.off)}
      {icon(
        // The name is all a screen reader says of the button, so the dot is in it.
        props.sideAsks ? "Side chat needs you" : "Side chat",
        props.onChat,
        <span className="relative flex">
          <MessagesSquare />
          {props.sideAsks && <NeedsYou className="absolute -top-0.5 -right-0.5" />}
        </span>,
      )}
      <div className="mt-auto grid gap-1">
        {icon("Settled threads", props.onSettled, <Archive />)}
        {icon("Agents", props.onAgents, <Bot />)}
        {icon("Settings", props.onSettings, <Settings2 />)}
      </div>
    </nav>
  );
}
