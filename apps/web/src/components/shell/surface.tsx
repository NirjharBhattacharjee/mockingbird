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

/** A scrolling, padded body, for the tabs without their own. */
const PAD = "min-h-0 flex-1 overflow-auto p-(--pad) text-(length:--text-panel)";

/** What a side panel tab shows. */
export function SurfaceBody(props: {
  s: Surface;
  state: VideoState;
  project: Project;
  /** The Video tab isn't on screen, so Colour shows its own picture. */
  picture?: boolean;
  /** The dock is open under the side panel. */
  dock?: boolean;
}) {
  switch (props.s.kind) {
    case "video":
      return <VideoPanel state={props.state} dock={props.dock} className="flex flex-1" />;
    case "colour":
      return (
        <div className={PAD}>
          <ColourTab picture={props.picture} />
        </div>
      );
    case "review":
      return (
        <div className={PAD}>
          <ReviewTab />
        </div>
      );
    case "chat":
      return <SideChat project={props.project} thread={props.s.id} />;
    case "library":
      return <LibraryView key={props.project.id} project={props.project} />;
  }
}
