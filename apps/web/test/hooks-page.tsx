import type { LibraryItem, ServerMessage, State } from "@mockingbird/wire";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Inspector } from "../src/components/video/inspector";
import { type Workspace, WorkspaceContext } from "../src/lib/context";
import { leave } from "../src/lib/leftover";
import type { Transport } from "../src/lib/transport";
import { useChange } from "../src/lib/use-change";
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

/** A change whose answer, and the video fetched after it, are in before the page draws again. */
const made: string[] = [];
function Changes() {
  const [video, setVideo] = useState<Parameters<typeof useChange>[0]>(() => ({}) as never);
  const change = useChange(video, () => setVideo({} as never), "t9");
  const ask = (name: string) => change.run(async () => void made.push(name));
  Object.assign(window, { ask, made });
  return null;
}

function Page({ project }: { project: string }) {
  useVideo(t, "t1", "a");
  const lost = useState<Record<string, string | undefined>>({});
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
      lost={lost}
    />
  );
}

const root = createRoot(document.body.appendChild(document.createElement("div")));
/** The editor of a conversation left with a no to be said, the agent idle by now. */
function Returned() {
  const video = useMemo(() => ({}) as Parameters<typeof useChange>[0], []);
  const { error } = useChange(video, () => {}, "t8");
  return <p data-returned>{error}</p>;
}
leave(
  "t8",
  Promise.reject(new Error("Wait for the agent to finish before changing the video by hand.")),
  [],
);

const show = (project: string) =>
  root.render(
    <WorkspaceContext value={{ t } as Workspace}>
      <Page project={project} />
      <Changes />
      <Returned />
    </WorkspaceContext>,
  );
Object.assign(window, {
  show,
  asked,
  library: (project: string) => {
    for (const on of heard) on({ type: "library", project });
  },
  threads: (...ids: string[]) => {
    const state = { projects: [{ id: "a", threads: ids.map((id) => ({ id })) }] } as State;
    for (const on of heard) on({ type: "state", state });
  },
});
show("a");
