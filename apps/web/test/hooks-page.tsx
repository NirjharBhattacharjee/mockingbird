import type { LibraryItem, ServerMessage } from "@mockingbird/wire";
import { createRoot } from "react-dom/client";
import { Inspector } from "../src/components/video/inspector";
import { type Workspace, WorkspaceContext } from "../src/lib/context";
import type { Transport } from "../src/lib/transport";
import { useVideo } from "../src/lib/use-video";

/**
 * A text's inspector and the video's hook by themselves, for what the app can't be
 * made to show: it starts a new editor for each conversation, and doesn't say
 * when it fetches.
 */

const heard = new Set<(m: ServerMessage) => void>();
const asked = { videos: 0 };
const t = {
  subscribe: (on: (m: ServerMessage) => void) => {
    heard.add(on);
    return () => heard.delete(on);
  },
  video: async () => {
    asked.videos++;
    return { outputs: [], versions: [], timelines: [], fonts: [], canKeep: false };
  },
  // Project a's library has a font; b's never answers.
  library: (project: string) =>
    project === "a"
      ? Promise.resolve({
          items: [{ kind: "fonts", name: "Mine.ttf", url: "mine" } as LibraryItem],
        })
      : new Promise(() => {}),
} as unknown as Transport;

function Page({ project }: { project: string }) {
  useVideo(t, "t1", "a");
  return (
    <Inspector
      kind="text"
      bar={{ id: "x1", start: 0, length: 2, label: "Hi", text: "Hi" }}
      tl={{ name: "v", length: 2, clips: [], texts: [], inserts: [], sound: [], captions: false }}
      fonts={["Mine"]}
      project={project}
      time={0}
      disabled={false}
      locked={false}
      onOps={() => {}}
    />
  );
}

const root = createRoot(document.body.appendChild(document.createElement("div")));
const show = (project: string) =>
  root.render(
    <WorkspaceContext value={{ t } as Workspace}>
      <Page project={project} />
    </WorkspaceContext>,
  );
Object.assign(window, {
  show,
  asked,
  library: (project: string) => {
    for (const on of heard) on({ type: "library", project });
  },
});
show("a");
