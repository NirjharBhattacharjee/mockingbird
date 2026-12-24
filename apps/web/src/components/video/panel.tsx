import { CircleAlert, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor } from "@/lib/editor";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Player } from "./player";
import { TimelineView } from "./timeline";
import { MISSING } from "./versions";

/**
 * The Video tab (#663): what the thread rendered and its timeline, stacked,
 * or side by side where it's wide, as in the dock. What each version changed
 * is the Review tab's.
 */
export function VideoPanel(props: { state: VideoState; className?: string }) {
  const { error, video } = props.state;
  const editor = useEditor();
  const loading = !editor && !error;
  // Mounted empty and filled after, so a screen reader hears it: one that comes with its
  // words already in it may not be read (#558).
  const [said, setSaid] = useState("");
  useEffect(() => setSaid(loading ? "Loading the video" : ""), [loading]);

  return (
    <section
      aria-label="Video"
      className={cn(
        "@container [container-type:size] min-h-0 min-w-0 flex-col overflow-y-auto",
        props.className,
      )}
    >
      {/* One column as wide as the panel: an auto column grows to its widest child, such as the empty player, whose ratio makes its least width 427 px (#402). */}
      <div className="grid grid-cols-1 gap-6 p-4 md:p-5 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @4xl:items-start">
        <p role="status" className="sr-only">
          {said}
        </p>
        {error && (
          <div
            role="alert"
            className="col-span-full flex items-center gap-2 text-sm text-muted-foreground"
          >
            <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1">
              {video ? `Couldn't update the video. ${error}` : error}
            </p>
            <Button variant="outline" size="sm" onClick={props.state.reload}>
              <RotateCw /> Try again
            </Button>
          </div>
        )}
        {!editor ? (
          loading && <Loading />
        ) : (
          <>
            <EditorPlayer />
            <EditorTimeline />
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
  // Not an empty timeline to fill: the thread's files are gone (#568).
  if (e.video.missing && e.video.timelines.length === 0) {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        {MISSING}
      </p>
    );
  }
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

/** The player and the timeline's shapes, shimmering, while the video loads. */
function Loading() {
  return (
    <div aria-hidden className="grid gap-4">
      <div className="skeleton skeleton-dark aspect-video w-full rounded-lg" />
      <div className="flex items-center gap-2">
        <div className="skeleton h-3 w-24 rounded-full" />
        <div className="skeleton ml-auto h-8 w-28 rounded-md" />
        <div className="skeleton h-8 w-32 rounded-md" />
      </div>
      <div className="grid gap-2 pt-2">
        <div className="skeleton h-3.5 w-20 rounded-full" />
        <div className="flex h-12 gap-1">
          {[18, 28, 8, 24, 16].map((w) => (
            <div key={w} className="skeleton h-full rounded-md" style={{ flexGrow: w }} />
          ))}
        </div>
      </div>
    </div>
  );
}
