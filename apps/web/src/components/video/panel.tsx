import type { Rendering, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { Check, ChevronDown, CircleAlert, Film, LoaderCircle, RotateCw } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { useChange } from "@/lib/use-change";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { ago } from "@/lib/video";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { type Hand, type Picked, Picture } from "./picture";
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
      <div className="grid gap-6 p-4 md:p-5">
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
  const [name, setName] = useState<string>();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const change = useChange(video, state.reload);
  const off = thread.running || thread.waiting || change.busy;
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
  const tl = video.timelines.find((x) => x.name === name) ?? video.timelines[0];
  const hand: Hand = {
    open,
    setOpen,
    picked,
    busy: change.busy,
    off,
    error: change.error,
    pick: (of, to) => {
      setName(of);
      setPicked(to);
      // A selection's controls are under the rows, so the rows open for it.
      if (to) setOpen(true);
    },
    edit: (of, ops) => {
      if (!off && ops.length > 0) change.run(() => w.t.edit(thread.id, { video: of, ops }));
    },
  };

  return (
    <>
      <Player
        thread={thread}
        state={state}
        video={video}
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

function Player(props: {
  thread: Thread;
  state: VideoState;
  video: ThreadVideo;
  /** The video a preview would be of; none when its timeline is empty. */
  render?: string;
  player: RefObject<HTMLVideoElement | null>;
  /** A render is ready to play. `same` when it's of the video the last one was of. */
  onLoaded: (same: boolean) => void;
  onTime: (seconds: number) => void;
  onSeeked: (player: HTMLVideoElement) => void;
  /** The video whose timeline shows, which the picture is taken to be of when the render doesn't say. */
  tl?: Timeline;
  time: number;
  hand: Hand;
}) {
  const { thread, state, render, hand } = props;
  const { outputs } = props.video;
  const w = useWorkspace();
  const asked = useChange(props.video, state.reload);
  const newest = outputs[0]?.name;
  // A pick lasts until a newer render arrives, which then plays instead.
  const [pick, setPick] = useState<{ name: string; newest?: string }>();
  const shown =
    (pick?.newest === newest && outputs.find((o) => o.name === pick?.name)) || outputs[0];
  const working = thread.running || thread.waiting;
  // The last render's shape holds the player's size while the next one loads, so a new
  // preview doesn't make everything under the player jump.
  const [shape, setShape] = useState("16 / 9");
  const of = props.video.timelines.find((t) => t.name === shown?.video) ?? props.tl;
  /** The video the render before this one was of. */
  const last = useRef<string>(undefined);
  // Asked for and not yet heard of counts as on its way, so the button can't be pressed twice.
  const making: Rendering | undefined =
    state.rendering ?? (asked.busy && render ? { video: render } : undefined);
  const failed = asked.error ?? state.failed;

  const button = render && (
    <Button
      size="sm"
      variant={shown ? "outline" : "secondary"}
      className="max-lg:h-10 pointer-coarse:h-10"
      disabled={working || !!making}
      title={working ? "Wait for the agent to finish." : undefined}
      onClick={() => asked.run(() => w.t.render(thread.id, { video: render }))}
    >
      Render a preview
    </Button>
  );
  // The draft's progress takes the place of something already there, never a line of its
  // own: a line that came and went would move the timeline under the pointer after each change.
  const alert = failed && !making && (
    <p role="alert" className="flex items-start gap-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      {failed}
    </p>
  );

  if (!shown) {
    return (
      <div className="grid gap-2">
        <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-lg bg-neutral-900 px-6 text-center text-neutral-300">
          <Film className="size-7 text-neutral-500" aria-hidden />
          <p className="max-w-xs text-sm text-balance">
            Your video will show here once the agent renders it.
          </p>
          {making ? (
            <span className="grid h-8 content-center gap-1.5 text-xs max-lg:h-10 pointer-coarse:h-10">
              <Making fraction={making.fraction} bar="w-40 bg-neutral-700" />
            </span>
          ) : (
            button
          )}
        </div>
        {alert}
      </div>
    );
  }

  // Follows the playhead every frame while playing; timeupdate alone moves it in jumps.
  const follow = (v: HTMLVideoElement) => {
    props.onTime(v.currentTime);
    if (!v.paused) requestAnimationFrame(() => follow(v));
  };

  return (
    <div className="grid gap-2">
      <div className="relative overflow-hidden rounded-lg bg-neutral-950">
        {/* biome-ignore lint/a11y/useMediaCaption: the agent's renders carry their captions burned in. */}
        <video
          key={shown.url + shown.name}
          ref={props.player}
          src={shown.url || undefined}
          controls
          preload="metadata"
          aria-label={shown.draft ? "Preview" : "Final video"}
          className="mx-auto block max-h-[min(50vh,28rem)] w-full object-contain"
          style={{ aspectRatio: shape }}
          onLoadedMetadata={(e) => {
            const { videoWidth: vw, videoHeight: vh } = e.currentTarget;
            if (vw && vh) setShape(`${vw} / ${vh}`);
            props.onLoaded(!!shown.video && shown.video === last.current);
            last.current = shown.video;
          }}
          onPlay={(e) => follow(e.currentTarget)}
          onSeeked={(e) => props.onSeeked(e.currentTarget)}
        />
        {of && (
          <Picture
            player={props.player}
            render={shown.url + shown.name}
            tl={of}
            time={props.time}
            picked={hand.open && of === props.tl ? hand.picked : undefined}
            disabled={hand.off}
            onPick={(to) => hand.pick(of.name, to)}
            onOps={(ops) => hand.edit(of.name, ops)}
          />
        )}
      </div>
      <div className="relative flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {making ? (
          // The bar sits in the gap between the player and this row.
          <Making fraction={making.fraction} bar="absolute inset-x-0 -top-1.5 bg-muted" />
        ) : (
          <>
            <span className="font-medium text-foreground">{shown.draft ? "Preview" : "Final"}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{ago(shown.at)}</span>
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          {outputs.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="text-muted-foreground">
                  Other renders <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {outputs.map((o) => (
                  <DropdownMenuItem key={o.name} onSelect={() => setPick({ name: o.name, newest })}>
                    <Check className={cn(o !== shown && "invisible")} aria-hidden />
                    {o.draft ? "Preview" : "Final"}, {ago(o.at)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {button}
        </span>
      </div>
      {alert}
    </div>
  );
}

/** A draft on its way: what it's doing, and a slim bar with the percent once the server knows it. */
function Making({ fraction, bar }: { fraction?: number; bar: string }) {
  const pct =
    fraction === undefined ? undefined : Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <>
      <span className="truncate">Making a preview{pct !== undefined && `, ${pct}%`}</span>
      <span
        role="progressbar"
        aria-label="Making a preview"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className={cn("block h-1 overflow-hidden rounded-full", bar)}
      >
        <span
          className={cn(
            "block h-full rounded-full bg-primary transition-[width]",
            pct === undefined && "w-1/4 animate-pulse",
          )}
          style={pct === undefined ? undefined : { width: `${pct}%` }}
        />
      </span>
    </>
  );
}
