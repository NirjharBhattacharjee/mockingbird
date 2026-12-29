import { LoaderCircle, Undo2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useWorkspace } from "@/lib/context";
import type { Editor } from "@/lib/editor";
import type { useGrading } from "@/lib/grade-draft";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { ago } from "@/lib/video";
import { Button } from "../ui/button";
import { Ask } from "../video/versions";

/** "clip 5", "clips 1 and 5", "clips 1, 2 and 5". */
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const clips = (ns: number[]) =>
  `clip${ns.length > 1 ? "s" : ""} ${ns.length > 1 ? `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}` : ns[0]}`;

/** An icon in the dock's row, no taller than the row where a finger is what presses it. */
export const ICON = "size-7 text-muted-foreground pointer-coarse:size-9";
/** A button with words there. */
const SMALL = "h-7 px-2.5 @max-4xl/dock:px-2";

/**
 * Save grade (#661): what's unsaved, saving or saved, the buttons to save
 * (Cmd/Ctrl+S) or discard it, the question when the agent changed a clip
 * under a grade not saved yet, and, once saved in a thread whose edit isn't
 * the video's yet, a way to keep it in the video. In the dock's row (`dock`)
 * the note is cut short where there's no room for it, and words go from the
 * buttons; the agent's question goes on a line of its own under the row.
 */
export function SaveGrade(props: {
  e: Editor;
  s: ReturnType<typeof useGrading>;
  dock?: boolean;
  /** The grading page's own buttons, after the note. */
  children?: ReactNode;
}) {
  const { e, s, dock } = props;
  const w = useWorkspace();
  const now = useNow();
  const [keeping, setKeeping] = useState(false);
  const { hand, thread, video } = e;
  /** Which clips aren't saved, which goes first where the dock's row is short of room. */
  const where = ` on ${clips(s.unsaved)}`;
  const text = s.off
    ? "The agent is working. You can grade once it's done."
    : hand.busy
      ? "Saving…"
      : s.conflicts.length
        ? `${cap(clips(s.conflicts))} changed while yours was unsaved.`
        : s.unsaved.length
          ? `Unsaved${where}`
          : s.savedTime
            ? `Saved ${ago(s.savedTime, now)}`
            : undefined;
  const keep = async (leave: string[]) => {
    setKeeping(false);
    await w.run(() => w.t.keep(thread.id, leave));
    e.state.reload();
  };

  const small = dock ? SMALL : undefined;
  const asks = s.conflicts.length > 0 && !s.off;
  const note = text && (
    <>
      {hand.busy && !s.off && (
        <LoaderCircle
          className="size-3.5 shrink-0 animate-spin text-muted-foreground"
          aria-hidden
        />
      )}
      <span
        role="status"
        title={dock ? text : undefined}
        className={cn(
          "text-(length:--text-secondary) text-muted-foreground",
          dock && "relative mr-1 min-w-0 truncate",
          dock && !asks && "@max-2xl/dock:sr-only",
        )}
      >
        {dock && text.endsWith(where) ? (
          <>
            Unsaved<span className="@max-4xl/dock:sr-only">{where}</span>
          </>
        ) : (
          text
        )}
      </span>
    </>
  );

  return (
    <>
      {asks ? (
        <div
          data-asks
          className={
            dock
              ? "contents @max-6xl/dock:order-last @max-6xl/dock:flex @max-6xl/dock:h-10 @max-6xl/dock:basis-full @max-6xl/dock:items-center @max-6xl/dock:justify-end @max-6xl/dock:gap-1"
              : "contents"
          }
        >
          {note}
          <Button size="sm" className={small} onClick={() => s.resolve(true)}>
            Keep mine
          </Button>
          <Button variant="outline" size="sm" className={small} onClick={() => s.resolve(false)}>
            Use the agent's
          </Button>
        </div>
      ) : (
        note
      )}
      {props.children}
      {!s.unsaved.length && !hand.busy && s.savedTime && video.canKeep && (
        <Button
          variant="outline"
          size="sm"
          className={small}
          disabled={thread.running}
          onClick={() => setKeeping(true)}
        >
          <span>
            Keep<span className="@max-4xl/dock:sr-only"> it in the video</span>
          </span>
        </Button>
      )}
      {s.unsaved.length > 0 && !(dock && asks) && (
        <Button
          variant="ghost"
          size="sm"
          className={cn("text-muted-foreground", small)}
          disabled={s.off || hand.busy}
          title="Discard what isn't saved"
          onClick={s.discard}
        >
          <Undo2 className="hidden @max-2xl/dock:block" aria-hidden />
          <span className="@max-2xl/dock:sr-only">Discard</span>
        </Button>
      )}
      <Button
        size="sm"
        className={small}
        disabled={!s.canSave}
        title="Save grade (⌘S or Ctrl+S)"
        onClick={s.save}
      >
        <span>
          Save<span className="@max-4xl/dock:sr-only"> grade</span>
        </span>
      </Button>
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
