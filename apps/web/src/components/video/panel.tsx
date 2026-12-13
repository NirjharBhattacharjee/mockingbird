import { CircleAlert, LoaderCircle, RotateCw } from "lucide-react";
import { useEditor } from "@/lib/editor";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Player } from "./player";
import { TimelineView } from "./timeline";
import { Versions } from "./versions";

/**
 * The video beside the conversation: what it rendered, its timeline, and
 * what each version changed. A part the dock shows (`drop`) is left out
 * here, so nothing is on the page twice.
 */
export function VideoPanel(props: {
  state: VideoState;
  className?: string;
  drop?: "timeline" | "versions";
}) {
  const { error, video } = props.state;
  const editor = useEditor();

  return (
    <section
      id="review-panel"
      aria-label="Video"
      className={cn("min-h-0 min-w-0 flex-col overflow-y-auto", props.className)}
    >
      {/* One column as wide as the panel: an auto column grows to its widest child, such as the empty player, whose ratio makes its least width 427 px (#402). */}
      <div className="grid grid-cols-1 gap-6 p-4 md:p-5">
        {error && (
          <div role="alert" className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1">{video ? "Couldn't update the video." : error}</p>
            <Button variant="outline" size="sm" onClick={props.state.reload}>
              <RotateCw /> Try again
            </Button>
          </div>
        )}
        {!editor ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading the video
            </p>
          )
        ) : (
          <>
            <EditorPlayer />
            {props.drop !== "timeline" && <EditorTimeline />}
            {props.drop !== "versions" && (
              <Versions thread={editor.thread} video={editor.video} reload={editor.state.reload} />
            )}
          </>
        )}
      </div>
    </section>
  );
}

function EditorPlayer() {
  const e = useEditor();
  if (!e) return null;
  return (
    <Player
      thread={e.thread}
      state={e.state}
      video={e.video}
      shown={e.shown}
      onPick={e.pickRender}
      render={e.tl?.clips.length ? e.tl.name : undefined}
      player={e.player}
      // A new render of the same video opens where the last one was, so a change made there is
      // seen there. Any other render opens at its start.
      onLoaded={(same) => (same ? e.seek(e.time) : e.played(e.player.current?.currentTime ?? 0))}
      onTime={e.played}
      onSeeked={e.seeked}
      tl={e.tl}
      time={e.time}
      hand={e.hand}
    />
  );
}

/** The open thread's timeline, in the panel or in the dock. */
export function EditorTimeline() {
  const e = useEditor();
  if (!e) return null;
  return (
    <TimelineView
      thread={e.thread}
      video={e.video}
      tl={e.tl}
      time={e.time}
      onSeek={e.seek}
      hand={e.hand}
      player={e.player}
    />
  );
}
