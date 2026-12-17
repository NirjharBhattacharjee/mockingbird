import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/lib/context";
import type { Editor } from "@/lib/editor";
import type { useGrading } from "@/lib/grade-draft";
import { useNow } from "@/lib/use-now";
import { ago } from "@/lib/video";
import { Button } from "../ui/button";
import { Ask } from "../video/versions";

/** "clip 5", "clips 1 and 5", "clips 1, 2 and 5". */
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const clips = (ns: number[]) =>
  `clip${ns.length > 1 ? "s" : ""} ${ns.length > 1 ? `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}` : ns[0]}`;

/**
 * The Colour tab's Save grade (#661): what's unsaved, saving or saved, the
 * buttons to save (Cmd/Ctrl+S) or discard it, the question when the agent
 * changed a clip under a grade not saved yet, and, once saved in a thread
 * whose edit isn't the video's yet, a way to keep it in the video. It's
 * drawn in the dock's header row (`#dock-actions`).
 */
export function SaveGrade(props: { e: Editor; s: ReturnType<typeof useGrading> }) {
  const { e, s } = props;
  const w = useWorkspace();
  const now = useNow();
  const [keeping, setKeeping] = useState(false);
  // It sits in the dock's header, where there's room; in the tab's own row without one.
  const [to, setTo] = useState<HTMLElement | null>(null);
  useEffect(() => setTo(document.getElementById("dock-actions")), []);
  const { hand, thread, video } = e;
  const text = s.off
    ? "The agent is working. You can grade once it's done."
    : hand.busy
      ? "Saving…"
      : s.conflicts.length
        ? `${cap(clips(s.conflicts))} changed while yours was unsaved.`
        : s.unsaved.length
          ? `Unsaved on ${clips(s.unsaved)}`
          : s.savedTime
            ? `Saved ${ago(s.savedTime, now)}`
            : undefined;
  const keep = async () => {
    setKeeping(false);
    await w.run(() => w.t.keep(thread.id));
    e.state.reload();
  };

  const bar = (
    <>
      {text && (
        <span
          role="status"
          className="flex items-center gap-1.5 text-(length:--text-secondary) text-muted-foreground"
        >
          {hand.busy && !s.off && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
          {text}
        </span>
      )}
      {s.conflicts.length > 0 && !s.off && (
        <>
          <Button size="sm" className="h-8" onClick={() => s.resolve(true)}>
            Keep mine
          </Button>
          <Button variant="outline" size="sm" className="h-8" onClick={() => s.resolve(false)}>
            Use the agent's
          </Button>
        </>
      )}
      {!s.unsaved.length && !hand.busy && s.savedTime && video.canKeep && (
        <Button
          variant="outline"
          size="sm"
          className="h-8"
          disabled={thread.running}
          onClick={() => setKeeping(true)}
        >
          Keep it in the video
        </Button>
      )}
      {s.unsaved.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 text-muted-foreground"
          disabled={s.off || hand.busy}
          onClick={s.discard}
        >
          Discard
        </Button>
      )}
      <Button
        size="sm"
        className="h-8"
        disabled={!s.canSave}
        title="Save grade (⌘S or Ctrl+S)"
        onClick={s.save}
      >
        Save grade
      </Button>
      <Ask
        asking={keeping ? { kind: "keep" } : undefined}
        replaces={video.replaces}
        onClose={() => setKeeping(false)}
        onConfirm={keep}
      />
    </>
  );
  return to ? createPortal(bar, to) : bar;
}
