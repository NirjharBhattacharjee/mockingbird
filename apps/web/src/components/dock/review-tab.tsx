import { useEditor } from "@/lib/editor";
import { Versions } from "../video/versions";

/** The Review tab: what each version changed, as a list, or in the dock as a strip of pictures. */
export function ReviewTab({ strip }: { strip?: boolean }) {
  const e = useEditor();
  if (!e) return null;
  return (
    <Versions
      thread={e.thread}
      video={e.video}
      reload={e.state.reload}
      older={e.state.older}
      strip={strip}
    />
  );
}
