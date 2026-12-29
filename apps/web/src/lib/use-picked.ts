import { useEffect, useState } from "react";
import { useWorkspace } from "./context";

/** What's picked when every project shows: no project's id is empty. */
export const ALL = "";

/**
 * The one project the thread list shows, or ALL. It's never saved. `reveal`
 * goes back to every project when the one named isn't showing: whatever the
 * user opens or brings back has to be there to see.
 */
export function usePicked() {
  const w = useWorkspace();
  const [picked, pick] = useState(ALL);
  const reveal = (project?: string) => pick((p) => (p === project ? p : ALL));
  const projects = w.state.projects.filter((p) => !p.archived);
  // Archived, or the only one left, it isn't still picked once another comes back.
  if (picked !== ALL && (projects.length < 2 || !projects.some((p) => p.id === picked))) pick(ALL);

  const open = projects.find((p) => p.threads.some((t) => t.id === w.current))?.id;
  useEffect(() => {
    if (w.current && open) pick((p) => (p === open ? p : ALL));
  }, [w.current, open]);
  return { picked, pick, reveal, open };
}
