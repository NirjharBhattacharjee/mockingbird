import type { Thread, ThreadVideo } from "@mockingbird/wire";
import { CircleAlert, LoaderCircle, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { onTimeline } from "@/lib/library";
import { stillThere } from "@/lib/pick";
import { useChange } from "@/lib/use-change";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { type Choice, shownOf, timelineOf } from "@/lib/video";
import { Button } from "../ui/button";
import type { Hand, Picked } from "./picture";
import { Player } from "./player";
import { TimelineView } from "./timeline";
import { Versions } from "./versions";

/** The video beside the conversation: what it rendered, its timeline, and what each version changed. */
export function VideoPanel(props: { thread: Thread; state: VideoState; className?: string }) {
  const { thread, state } = props;
  const { video, error } = state;

  return (
    <section
      aria-label="Video"
      className={cn("min-h-0 min-w-0 flex-col overflow-y-auto", props.className)}
    >
      {/* One column as wide as the panel: an auto column grows to its widest child, such as the empty player, whose ratio makes its least width 427 px (#402). */}
      <div className="grid grid-cols-1 gap-6 p-4 md:p-5">
        {error && (
          <div role="alert" className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1">{video ? "Couldn't update the video." : error}</p>
            <Button variant="outline" size="sm" onClick={state.reload}>
              <RotateCw /> Try again
            </Button>
          </div>
        )}
        {!video ? (
          !error && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading the video
            </p>
          )
        ) : (
          <>
            <Editor key={thread.id} thread={thread} state={state} video={video} />
            <Versions thread={thread} video={video} reload={state.reload} />
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The player and the timeline. They share where the player is, what's
 * selected and the one change being made, so something selected on the
 * timeline is selected in the picture too, and either locks both.
 */
function Editor(props: { thread: Thread; state: VideoState; video: ThreadVideo }) {
  const { thread, state, video } = props;
  const w = useWorkspace();
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  // What the user picked: a render and a video. Each holds until a newer render arrives (#401).
  const [render, setRender] = useState<Choice>();
  const [chosen, setChosen] = useState<Choice>();
  const newest = video.outputs[0]?.name;
  const shown = shownOf(video.outputs, render);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const change = useChange(video, state.reload, thread.id);
  const working = thread.running || thread.waiting;
  const off = working || change.busy;
  /** Where the timeline last sent the player, until the player goes somewhere of its own. */
  const sent = useRef<number>(undefined);
  // Without a render there's no player to move, and the timeline's own marker still does.
  const seek = (seconds: number) => {
    sent.current = seconds;
    if (player.current) player.current.currentTime = seconds;
    setTime(seconds);
  };
  const played = (seconds: number) => {
    sent.current = undefined;
    setTime(seconds);
  };
  // A render shorter than the timeline stops at its own end when it's sent past it. The
  // marker stays where the timeline put it, so a clip past that end can still be split.
  const seeked = (v: HTMLVideoElement) => {
    if (v.ended && sent.current !== undefined && sent.current > v.currentTime) return;
    played(v.currentTime);
  };
  const tl = timelineOf(video, shown, chosen);
  // The library adds footage to the video showing here.
  const showing = tl?.name;
  useEffect(() => {
    if (showing === undefined) return;
    onTimeline.set(thread.id, showing);
    return () => void onTimeline.delete(thread.id);
  }, [thread.id, showing]);
  // What was selected and is no longer there is let go of, so it isn't back when the bar is (#416).
  useEffect(() => {
    if (picked && tl && !stillThere(tl, picked.kind, picked.id)) setPicked(undefined);
  }, [tl, picked]);
  // A no said while the rows are shut, such as one left from before the person moved away, opens them.
  useEffect(() => {
    if (change.error) setOpen(true);
  }, [change.error]);
  const hand: Hand = {
    open,
    // What a refusal said is about what was open then, not what's open now (#416).
    setOpen: (to) => {
      change.clear();
      setOpen(to);
    },
    picked,
    busy: change.busy,
    off,
    error: change.error,
    pick: (of, to) => {
      change.clear();
      setChosen({ name: of, newest });
      setPicked(to);
      // A selection's controls are under the rows, so the rows open for it.
      if (to) setOpen(true);
    },
    edit: (of, ops) => {
      // One asked for while another is being made waits for it (#424).
      if (!working && ops.length > 0) change.run(() => w.t.edit(thread.id, { video: of, ops }));
    },
  };

  return (
    <>
      <Player
        thread={thread}
        state={state}
        video={video}
        shown={shown}
        // A render picked is of its own video, so the timeline follows it, not a video picked before.
        onPick={(name) => {
          setRender({ name, newest });
          setChosen(undefined);
          // Something picked on the other video could share an id with something on this one.
          setPicked(undefined);
        }}
        render={tl?.clips.length ? tl.name : undefined}
        player={player}
        // A new render of the same video opens where the last one was, so a change made there is
        // seen there. Any other render opens at its start.
        onLoaded={(same) => (same ? seek(time) : played(player.current?.currentTime ?? 0))}
        onTime={played}
        onSeeked={seeked}
        tl={tl}
        time={time}
        hand={hand}
      />
      <TimelineView thread={thread} video={video} tl={tl} time={time} onSeek={seek} hand={hand} />
    </>
  );
}
