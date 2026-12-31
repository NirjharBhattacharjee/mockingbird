import { CircleAlert, LoaderCircle } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/lib/context";
import type { Editor } from "@/lib/editor";
import type { useGrading } from "@/lib/grade-draft";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { ago } from "@/lib/video";
import { Button } from "../ui/button";
import { Ask } from "../video/versions";
import { PLAIN } from "./choice";

/** "clip 5", "clips 1 and 5", "clips 1, 2 and 5". */
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const clips = (ns: number[]) =>
  `clip${ns.length > 1 ? "s" : ""} ${ns.length > 1 ? `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}` : ns[0]}`;

/** An icon in the dock's row, no taller than the row where a finger is what presses it. */
export const ICON =
  "size-7 rounded-(--corner) text-muted-foreground aria-pressed:bg-(--picked) aria-pressed:text-foreground pointer-coarse:size-9";
/** A button with words in its row. */
const SMALL = "h-7 rounded-(--corner) px-2.5 @max-4xl/dock:px-2 @max-2xl/dock:px-1.5";

/** The one that saves, or keeps what would be. */
const MAIN = "shadow-(--touch) disabled:bg-foreground/8";

/** What the dock's row gives Save grade. */
export type InRow = {
  /** Where the agent's question goes: after the row, so the keyboard gets to it in the order it's seen. */
  asks: HTMLElement | null;
  /** On the timeline, which has nothing of its own to save: it says so only while there is, or there just was. */
  timeline?: boolean;
};

/**
 * Save grade (#661): what's unsaved, saving or saved, the buttons to save
 * (Cmd/Ctrl+S) or discard it, the question when the agent changed a clip
 * under a grade not saved yet, and, once saved in a thread whose edit isn't
 * the video's yet, a way to keep it in the video. In the dock's row (`dock`)
 * the note is cut short where there's no room for it, and words go from the
 * buttons; the agent's question has a strip of its own under the row.
 */
export function SaveGrade(props: {
  e: Editor;
  s: ReturnType<typeof useGrading>;
  dock?: InRow;
  /** The grading page's own buttons, after the note. */
  children?: ReactNode;
}) {
  const { e, s, dock } = props;
  const w = useWorkspace();
  const now = useNow();
  const [keeping, setKeeping] = useState(false);
  const { hand, thread, video } = e;
  /** On the timeline with no grade to save: a change being made is one of its own, which this says nothing of. */
  const idle = dock?.timeline && !s.unsaved.length;
  const busy = hand.busy && !idle;
  // Saved from the timeline, it says so there for a minute or two, and for as long as its question is open.
  const quiet = idle && !keeping && !(s.savedTime && now - s.savedTime < 60_000);
  /** The note, and the end of it, which goes first where the dock's row is short of room. */
  const [text, more = ""] = s.off
    ? ["The agent is working", ". You can grade once it's done."]
    : busy
      ? ["Saving…"]
      : s.conflicts.length
        ? [`${cap(clips(s.conflicts))} changed while yours was unsaved.`]
        : s.unsaved.length
          ? ["Unsaved", ` on ${clips(s.unsaved)}`]
          : s.savedTime
            ? ["Saved", ` ${ago(s.savedTime, now)}`]
            : [];
  const keep = async (leave: string[]) => {
    setKeeping(false);
    await w.run(() => w.t.keep(thread.id, leave));
    e.state.reload();
  };

  const small = dock ? SMALL : undefined;
  /** For a button with nothing to do now: gone where the row is short of room, which on the timeline is sooner. */
  const shut = dock && (dock.timeline ? "@max-4xl/dock:hidden" : "@max-2xl/dock:hidden");
  const asks = s.conflicts.length > 0 && !s.off;
  const note = text && (
    <>
      {busy && !s.off && (
        <LoaderCircle
          className="size-3.5 shrink-0 animate-spin text-muted-foreground"
          aria-hidden
        />
      )}
      <span
        role="status"
        title={dock ? text + more : undefined}
        className={cn(
          "text-(length:--text-secondary) text-muted-foreground",
          dock && !asks && "relative mr-1 min-w-0 shrink-[99] truncate",
          // Discard and Save say it where there's no room for more; while it's saving, this does.
          dock && !asks && !busy && "@max-2xl/dock:sr-only",
          dock?.timeline && s.unsaved.length > 0 && !busy && "@max-4xl/dock:sr-only",
        )}
      >
        {text}
        {more && <span className={cn(dock && "@max-4xl/dock:sr-only")}>{more}</span>}
      </span>
    </>
  );

  const question = asks && (
    <>
      {note}
      <span className={cn("flex gap-1", dock && "ml-auto")}>
        <Button size="sm" className={cn(small, dock && MAIN)} onClick={() => s.resolve(true)}>
          Keep mine
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={cn(small, PLAIN)}
          onClick={() => s.resolve(false)}
        >
          Use the agent's
        </Button>
      </span>
    </>
  );
  const keeps = !s.unsaved.length && !busy && s.savedTime && video.canKeep;

  if (quiet) return null;
  return (
    <>
      {!asks && note}
      {asks && !dock && question}
      {asks &&
        dock?.asks &&
        createPortal(
          <div
            data-asks
            className="raised flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 @6xl/dock:px-4"
          >
            <CircleAlert className="size-4 shrink-0 text-warning" aria-hidden />
            {question}
          </div>,
          dock.asks,
        )}
      {props.children}
      {keeps && (
        <Button
          variant="outline"
          size="sm"
          className={cn(small, PLAIN)}
          disabled={thread.running || hand.busy}
          onClick={() => setKeeping(true)}
        >
          <span>
            Keep<span className="@max-4xl/dock:sr-only"> it</span> in
            <span className="@max-4xl/dock:sr-only"> the</span> video
          </span>
        </Button>
      )}
      {s.unsaved.length > 0 && !(dock && asks) && (
        <Button
          variant="ghost"
          size="sm"
          className={cn("text-muted-foreground", small, hand.busy && shut)}
          disabled={s.off || hand.busy}
          title="Discard what isn't saved"
          onClick={s.discard}
        >
          Discard
        </Button>
      )}
      {!idle && (
        <Button
          size="sm"
          // Shut with nothing to save, it gives its room to Keep, and while it's saving to the note.
          className={cn(small, dock && MAIN, (keeps || hand.busy) && shut)}
          disabled={!s.canSave}
          title="Save grade (⌘S or Ctrl+S)"
          onClick={s.save}
        >
          <span>
            Save<span className="@max-4xl/dock:sr-only"> grade</span>
          </span>
        </Button>
      )}
      <Ask
        thread={thread.id}
        asking={keeping ? { kind: "keep" } : undefined}
        replaces={video.replaces}
        takes={video.takes}
        onClose={() => setKeeping(false)}
        onConfirm={keep}
      />
    </>
  );
}
