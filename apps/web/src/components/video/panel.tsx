import { CircleAlert, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor } from "@/lib/editor";
import { useWide } from "@/lib/layout";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Player, tall } from "./player";
import { TimelineView, Trouble } from "./timeline";
import { MISSING } from "./versions";

/**
 * The Video tab (#663): what the thread rendered, and in a window too narrow
 * for a dock its timeline under it. What each version changed is the Changes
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
      {/* As tall as the panel, so the picture gives way to what's under it and nothing scrolls. Under
          1024 px the timeline is under it too, and the panel scrolls. In one too short even for the
          least picture it scrolls as well, so the room at the foot is an item of its own: padding
          would be scrolled over. A short one has thinner edges, for a larger picture. */}
      <div className="flex min-w-0 flex-col gap-2 p-4 lg:h-[100cqh] lg:pb-0 lg:after:h-2 lg:after:shrink-0 lg:after:content-[''] lg:[@container(max-height:24rem)]:px-2 lg:[@container(max-height:24rem)]:pt-2 lg:[@container(max-height:24rem)]:after:h-px">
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
            {wide ? (
              <EditorTrouble dock={props.dock} />
            ) : (
              <div className="mt-4 grid grid-cols-1">
                <EditorTimeline />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function EditorPlayer(props: { wide: boolean }) {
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

/** The player's shape and its rows', and the timeline's where it's under them, shimmering, while the video loads. */
function Loading(props: { wide: boolean }) {
  return (
    <div aria-hidden className="contents">
      <div data-loading-frame className="flex min-h-40 flex-col">
        <div
          className="skeleton skeleton-dark min-h-0 rounded-lg max-lg:max-h-[min(50vh,28rem)]"
          style={{ flexBasis: tall(16 / 9) }}
        />
        <div className="flex h-6 shrink-0 items-center max-lg:h-10 pointer-coarse:h-10">
          <div className="skeleton h-1 w-full rounded-full" />
        </div>
        <div className="flex h-7 shrink-0 items-center gap-2 max-lg:h-10 pointer-coarse:h-10">
          <div className="skeleton size-7 rounded-md" />
          <div className="skeleton h-3 w-20 rounded-full" />
          <div className="skeleton ml-auto h-7 w-28 rounded-md" />
        </div>
      </div>
      <div className="flex h-8 shrink-0 items-center gap-2 max-lg:h-10 pointer-coarse:h-10 @max-[440px]:h-17 @max-[440px]:max-lg:h-21 @max-[440px]:pointer-coarse:h-21 @max-[440px]:flex-wrap">
        <div className="@max-[440px]:w-full">
          <div className="skeleton h-3 w-24 rounded-full" />
        </div>
        <div className="skeleton ml-auto h-8 w-28 rounded-md @max-[440px]:ml-0" />
        <div className="skeleton h-8 w-32 rounded-md" />
      </div>
      {!props.wide && (
        <div className="mt-4 grid gap-2">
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
