import type { Timeline } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { AWAY, goneOn, missingSaid } from "@/lib/video";

/** Over the timeline: the files on it that can't be found, in one message (#909), or that the project's folder can't (#950). */
export function Missing({ tl, away }: { tl: Timeline; away?: boolean }) {
  const names = goneOn(tl);
  if (names.length === 0) return null;
  return (
    <p role="alert" data-gone className="flex items-start gap-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 wrap-anywhere">{away ? AWAY : missingSaid(names)}</span>
    </p>
  );
}
