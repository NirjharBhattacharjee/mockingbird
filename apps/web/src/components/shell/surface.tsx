import type { Project } from "@mockingbird/wire";
import type { Layout, SetLayout } from "@/lib/layout";
import type { Kind } from "@/lib/surfaces";
import type { VideoState } from "@/lib/use-video";
import { ColourTab } from "../dock/colour-tab";
import { ReviewTab } from "../dock/review-tab";
import { LibraryView } from "../library";
import { VideoPanel } from "../video/panel";
import { ChatTab } from "./chat-tab";

/** A scrolling, padded body, for the tabs without their own. */
const PAD = "min-h-0 flex-1 overflow-auto p-(--pad) text-(length:--text-panel)";

/** What a side panel tab shows. */
export function SurfaceBody(props: {
  kind: Kind;
  state: VideoState;
  project: Project;
  layout: Layout;
  set: SetLayout;
  /** It's on screen, and not only kept as it was. */
  showing: boolean;
}) {
  const { project } = props;
  switch (props.kind) {
    case "video":
      return <VideoPanel state={props.state} dock={props.layout.dock} className="flex flex-1" />;
    case "colour":
      return (
        <div className={PAD}>
          {/* The Video tab isn't on screen beside it, so it shows its own picture. */}
          <ColourTab picture />
        </div>
      );
    case "review":
      return (
        <div className={PAD}>
          <ReviewTab />
        </div>
      );
    case "chat":
      return (
        <ChatTab
          key={project.id}
          project={project}
          layout={props.layout}
          set={props.set}
          showing={props.showing}
        />
      );
    case "library":
      return <LibraryView key={project.id} project={project} showing={props.showing} />;
  }
}
