import type { Project } from "@mockingbird/wire";
import {
  Clapperboard,
  FolderOpen,
  type LucideIcon,
  MessagesSquare,
  Palette,
  Rows3,
} from "lucide-react";
import type { Kind, Surface } from "@/lib/surfaces";
import type { VideoState } from "@/lib/use-video";
import { ColourTab } from "../dock/colour-tab";
import { ReviewTab } from "../dock/review-tab";
import { LibraryView } from "../library";
import { SideChat } from "../side-chat";
import { VideoPanel } from "../video/panel";

export const ICONS: Record<Kind, LucideIcon> = {
  video: Clapperboard,
  colour: Palette,
  review: Rows3,
  chat: MessagesSquare,
  library: FolderOpen,
};

/** The scrolling, padded body the dock gave its tabs, for the ones without their own. */
const PAD = "min-h-0 flex-1 overflow-auto p-(--pad) text-(length:--text-panel)";

/** What a tab shows, in the side panel or the dock. Each lays itself out to the room it has. */
export function SurfaceBody(props: {
  s: Surface;
  dock?: boolean;
  state: VideoState;
  project: Project;
  /** The Video tab isn't on screen, so Colour shows its own picture. */
  picture?: boolean;
}) {
  switch (props.s.kind) {
    case "video":
      return <VideoPanel state={props.state} className="flex flex-1" />;
    case "colour":
      return (
        <div className={PAD}>
          <ColourTab picture={props.picture} />
        </div>
      );
    case "review":
      return (
        <div className={PAD}>
          <ReviewTab strip={props.dock} />
        </div>
      );
    case "chat":
      return <SideChat project={props.project} thread={props.s.id} />;
    case "library":
      return <LibraryView key={props.project.id} project={props.project} />;
  }
}
