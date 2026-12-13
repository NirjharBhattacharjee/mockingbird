import { useEffect } from "react";
import { useEditor } from "@/lib/editor";
import { EditorTimeline } from "../video/panel";

/** The Timeline tab: the thread's timeline with all its rows, out of the review panel while it shows. */
export function TimelineTab() {
  const e = useEditor();
  const open = e?.hand.open;
  const setOpen = e?.hand.setOpen;
  // The dock has the room, so the rows open when the tab does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on first show, so "Fewer rows" still works.
  useEffect(() => {
    if (open === false) setOpen?.(true);
  }, []);
  return <EditorTimeline />;
}
