import { useEditor } from "@/lib/editor";
import { Versions } from "../video/versions";

/** The Review tab: what keeping would change in the video, and the history, as rows of pictures. */
export function ReviewTab() {
  const e = useEditor();
  if (!e) return null;
  return (
    <Versions thread={e.thread} video={e.video} reload={e.state.reload} older={e.state.older} />
  );
}
