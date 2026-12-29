import { CircleAlert, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor } from "@/lib/editor";
import { useWide } from "@/lib/layout";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Player } from "./player";
import { TimelineView, Trouble } from "./timeline";
import { MISSING } from "./versions";

/**
 * The Video tab (#663): what the thread rendered, and in a window too narrow
 * for a dock its timeline under it. What each version changed is the Review
 * tab's.
 */
export function VideoPanel(props: {
  state: VideoState;
  /** The dock is open under it. */
  dock?: boolean;
  className?: string;
}) {
  const { error, video } = props.state;
  const editor = useEditor();
  const wide = useWide();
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
      <div className="grid grid-cols-1 gap-6 p-4 md:p-5">
        <p role="status" className="sr-only">
          {said}
        </p>
        {error && (
          <div role="alert" className="flex items-center gap-2 text-sm text-muted-foreground">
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
          loading && <Loading wide={wide} />
        ) : (
          <>
            <EditorPlayer wide={wide} />
            {wide ? <EditorTrouble dock={props.dock} /> : <EditorTimeline />}
          </>
        )}
      </div>
    </section>
  );
}

function EditorPlayer(props: { wide: boolean }) {
  const e = useEditor();
  // A play still waiting for the player when its tab goes isn't one for the next time it opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as the player goes.
  useEffect(() => e?.closed, []);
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
      onLoaded={e.loaded}
      onTime={e.played}
      onSeeked={e.seeked}
      tl={e.tl}
      time={e.time}
      // The dock's rows are always open, so what's selected there is marked in the picture.
      hand={props.wide ? { ...e.hand, open: true } : e.hand}
    />
  );
}

/** The open thread's timeline: under the player in a narrow window, and in the dock at 1024 px and wider. */
export function EditorTimeline(props: { dock?: boolean; onPlay?: () => void; trouble?: boolean }) {
  const e = useEditor();
  if (!e) return null;
  // Not an empty timeline to fill: the thread's files are gone (#568).
  if (e.video.missing && e.video.timelines.length === 0) return <Gone dock={props.dock} />;
  return (
    <TimelineView
      thread={e.thread}
      video={e.video}
      tl={e.tl}
      time={e.time}
      onSeek={e.seek}
      hand={e.hand}
      player={e.player}
      dock={props.dock}
      trouble={props.trouble}
      onPlay={e.play && (props.onPlay ?? e.play)}
    />
  );
}

function Gone(props: { dock?: boolean }) {
  return (
    <p role="alert" className={cn("flex items-start gap-2 text-sm", props.dock && "p-4")}>
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      {MISSING}
    </p>
  );
}

/** What's wrong with the video's files, where no timeline says it: by the player, and on the grading pages. */
export function EditorTrouble(props: { dock?: boolean }) {
  const e = useEditor();
  const none = !e?.video.timelines.length;
  // With no timeline at all, an open dock says it: one place, so it isn't read out twice.
  if (!e || (none && props.dock)) return null;
  return none && e.video.missing ? <Gone /> : <Trouble video={e.video} tl={e.tl} />;
}

/** The player's shape, and the timeline's where it's under it, shimmering, while the video loads. */
function Loading(props: { wide: boolean }) {
  return (
    <div aria-hidden className="grid grid-cols-1 gap-4">
      <div className="skeleton skeleton-dark aspect-video w-full rounded-lg" />
      <div className="flex items-center gap-2">
        <div className="skeleton h-3 w-24 rounded-full" />
        <div className="skeleton ml-auto h-8 w-28 rounded-md" />
        <div className="skeleton h-8 w-32 rounded-md" />
      </div>
      {!props.wide && (
        <div className="grid gap-2 pt-2">
          <div className="skeleton h-3.5 w-20 rounded-full" />
          <div className="flex h-12 gap-1">
            {[18, 28, 8, 24, 16].map((w) => (
              <div key={w} className="skeleton h-full rounded-md" style={{ flexGrow: w }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
