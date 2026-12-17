import { useEditor } from "@/lib/editor";
import { Versions } from "../video/versions";

/** The Review tab: the thread's versions as a strip of pictures, out of the review panel while it shows. */
export function ReviewTab() {
  const e = useEditor();
  if (!e) return null;
  return (
    <Versions
      thread={e.thread}
      video={e.video}
      reload={e.state.reload}
      older={e.state.older}
      strip
    />
  );
}
