import type { Output, Rendering, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { Check, ChevronDown, CircleAlert, Film } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { useChange } from "@/lib/use-change";
import { useViewer, viewer } from "@/lib/use-grade";
import { useNow } from "@/lib/use-now";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { emptied, kindSaid, madeWhen } from "@/lib/video";
import { SaveCopy } from "../save-copy";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Graded } from "./graded";
import { type Hand, Picture } from "./picture";

/** The player beside the conversation: the render shown, its progress, and the other renders to pick from. */
export function Player(props: {
  thread: Thread;
  state: VideoState;
  video: ThreadVideo;
  /** The render the player shows, and how the user picks another. */
  shown?: Output;
  onPick: (name: string) => void;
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
  const { thread, state, render, hand, shown } = props;
  const { outputs } = props.video;
  const w = useWorkspace();
  const graded = useViewer();
  const now = useNow();
  const asked = useChange(props.video, state.reload, `${thread.id}/preview`);
  const working = thread.running || thread.waiting;
  // The last render's shape holds the player's size while the next one loads, so a new
  // preview doesn't make everything under the player jump.
  const [shape, setShape] = useState("16 / 9");
  // A look board is of no video: nothing on it can be picked (#420).
  const of = shown?.board
    ? undefined
    : (props.video.timelines.find((t) => t.name === shown?.video) ?? props.tl);
  /** The video the render before this one was of. */
  const last = useRef<string>(undefined);
  // Which button was pressed: until the server says, that's the one on its way.
  const [full, setFull] = useState(false);
  /** A mark in the picture is being dragged. */
  const [held, setHeld] = useState(false);
  // Asked for and not yet heard of counts as on its way, so the button can't be pressed twice.
  const making: Rendering | undefined =
    state.rendering ??
    (asked.busy && render ? { video: render, ...(full && { full: true }) } : undefined);
  const failed = asked.error ?? state.failed;
  // The full video can be stopped once the server has it (#567); a preview is over in moments.
  const stop =
    state.rendering?.full && (() => void w.t.stopRender(thread.id).catch(() => undefined));
  const dir = w.state.projects.find((p) => p.id === thread.project)?.dir;
  // A video swapped or taken away mid-play never sends its pause, so it stops counting as playing here.
  const playingKey = shown && shown.url + shown.name;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the video changes.
  useEffect(() => () => viewer.set({ playing: false, rate: 1 }), [playingKey]);

  const start = (whole: boolean) => {
    setFull(whole);
    asked.run(() =>
      w.t
        .render(thread.id, { video: render as string, ...(whole && { full: true }) })
        .catch((e) => {
          state.reload(); // a no may be news to the page: the project's folder is gone
          throw e;
        }),
    );
  };
  // Refused because the folder was gone: over once it's back (#950).
  const { away } = props.video;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the folder's return clears it.
  useEffect(() => {
    if (!away) asked.clear();
  }, [away]);
  const button = (whole: boolean) =>
    render && (
      <Button
        size="sm"
        variant={shown ? "outline" : "secondary"}
        className="max-lg:h-10 pointer-coarse:h-10"
        disabled={working || !!making}
        title={working ? "Wait for the agent to finish." : undefined}
        onClick={() => start(whole)}
      >
        {whole ? "Render the full video" : "Render a preview"}
      </Button>
    );
  const buttons = (
    <>
      {button(false)}
      {button(true)}
    </>
  );
  // The draft's progress takes the place of something already there, never a line of its
  // own: a line that came and went would move the timeline under the pointer after each change.
  const alert = failed && !making && (
    <p role="alert" className="flex items-start gap-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 wrap-anywhere">{failed}</span>
    </p>
  );

  const none = emptied(shown, props.tl);
  if (!shown || none) {
    // Before anything is rendered, the colour tab's still is the only picture there is, and
    // what the box said moves under it.
    const still = !none && !!graded.graded;
    const progress = making ? (
      <span className="grid min-h-8 content-center gap-1.5 text-xs max-lg:min-h-10 pointer-coarse:min-h-10">
        <Making
          {...making}
          stop={stop || undefined}
          bar={still ? "w-40 bg-muted" : "w-40 bg-neutral-700"}
        />
      </span>
    ) : (
      render && (
        <span className={cn("flex flex-wrap gap-2", still ? "justify-end" : "justify-center")}>
          {buttons}
        </span>
      )
    );
    return (
      <div className="grid gap-2">
        <div className="relative flex aspect-video flex-col items-center justify-center gap-3 overflow-hidden rounded-lg bg-neutral-900 px-6 text-center text-neutral-300">
          {still ? (
            <Graded {...graded} controls={false} />
          ) : (
            <>
              <Film className="size-7 text-neutral-500" aria-hidden />
              <p className="max-w-xs text-sm text-balance">
                {none
                  ? "This video has no clips yet, so there's nothing to preview."
                  : "Your video will show here once the agent renders it."}
              </p>
              {progress}
            </>
          )}
        </div>
        {still && progress}
        {alert}
      </div>
    );
  }

  // Follows the playhead every frame while playing; timeupdate alone moves it in jumps.
  const follow = (v: HTMLVideoElement) => {
    props.onTime(v.currentTime);
    if (!v.paused) requestAnimationFrame(() => follow(v));
  };

  const wide = ratio(shape) ?? 16 / 9;
  return (
    <div className="grid gap-2">
      {/* The video's own shape, as large as fits: a vertical one is a narrow box with the buttons
          beside it, not a wide box with black sides. Where there's no room beside it they go under.
          No taller than the tab (cqh), less its padding, so the short dock doesn't scroll. A vertical
          one, or any beside the timeline as in the dock, leaves room for the buttons' column (--beside). */}
      <div
        className={cn(
          "flex flex-wrap items-end gap-x-4 gap-y-2",
          wide < 1 ? "[--beside:11rem]" : "@4xl:[--beside:11rem]",
        )}
      >
        <div
          data-player
          className="relative max-w-full shrink-0 overflow-hidden rounded-lg bg-neutral-950"
          style={{
            aspectRatio: shape,
            width: `min(100% - var(--beside, 0rem), calc(min(50vh, 28rem, 100cqh - 2.5rem) * ${wide}))`,
          }}
        >
          {/* biome-ignore lint/a11y/useMediaCaption: the agent's renders carry their captions burned in. */}
          <video
            key={shown.url + shown.name}
            ref={props.player}
            src={shown.url || undefined}
            controls
            preload="metadata"
            aria-label={kindSaid(shown) === "Final" ? "Final video" : kindSaid(shown)}
            className="block size-full object-contain"
            onLoadedMetadata={(e) => {
              const { videoWidth: vw, videoHeight: vh } = e.currentTarget;
              if (vw && vh) setShape(`${vw} / ${vh}`);
              props.onLoaded(!!shown.video && shown.video === last.current);
              last.current = shown.video;
            }}
            onPlay={(e) => {
              viewer.set({ playing: true });
              follow(e.currentTarget);
            }}
            onPause={() => viewer.set({ playing: false })}
            onRateChange={(e) => viewer.set({ rate: e.currentTarget.playbackRate })}
            onEnded={() => viewer.set({ playing: false })}
            onEmptied={() => viewer.set({ playing: false })}
            onSeeked={(e) => props.onSeeked(e.currentTarget)}
          />
          {/* The player's time picks the live view's clip, so only over a render of this timeline
            as it is now: not an older one (`stale`), another video's or a look board. */}
          <Graded
            {...graded}
            controls
            tl={of === props.tl && !shown.stale ? of : undefined}
            time={props.time}
            framed={shown.board ? undefined : props.tl}
            shape={ratio(shape)}
          />
          {/* Over a render older than the timeline, the marks would be of things it doesn't show
            (#569), so they wait for the draft on its way. With none coming, they show again.
            One being dragged stays until it's let go: a save may land mid-drag (#1104). */}
          {of && !graded.graded && (held || !(shown.stale && making?.video === of.name)) && (
            <Picture
              player={props.player}
              render={shown.url + shown.name}
              tl={of}
              time={props.time}
              picked={hand.open && of === props.tl ? hand.picked : undefined}
              disabled={hand.off}
              onPick={(to) => hand.pick(of.name, to)}
              onOps={(ops) => hand.edit(of.name, ops)}
              onHold={setHeld}
            />
          )}
        </div>
        <div className="flex min-w-40 flex-1 flex-wrap items-center gap-x-2 gap-y-2 text-xs text-muted-foreground">
          <div className="relative flex min-w-0 items-center gap-x-2 pb-1.5">
            {making ? (
              // The bar sits under what this row says, in the room kept for it.
              <Making
                {...making}
                stop={stop || undefined}
                bar="absolute inset-x-0 bottom-0 bg-muted"
              />
            ) : (
              <>
                <span className="font-medium text-foreground">{kindSaid(shown)}</span>
                <span aria-hidden>·</span>
                <span className="truncate">{madeWhen(shown, now)}</span>
              </>
            )}
          </div>
          <span className="flex flex-wrap items-center gap-1">
            {outputs.length > 1 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="text-muted-foreground">
                    Other renders <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {outputs.map((o) => (
                    <DropdownMenuItem key={o.name} onSelect={() => props.onPick(o.name)}>
                      <Check className={cn(o !== shown && "invisible")} aria-hidden />
                      {kindSaid(o)}, {madeWhen(o, now)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {shown.final && dir && (
              <SaveCopy url={shown.url} dir={dir} title={shown.video ?? "the video"} />
            )}
            {buttons}
          </span>
        </div>
      </div>
      {alert}
    </div>
  );
}

/** "1080 / 1920" as a number. */
const ratio = (shape: string) => {
  const [w, h] = shape.split("/").map(Number);
  return w && h ? w / h : undefined;
};

/**
 * A draft or the full video on its way: what it's doing, and a slim bar with the percent once the
 * server knows it. `stop` stops it; a change made by hand meanwhile shows once it's done (#567).
 */
function Making({
  fraction,
  full,
  queued,
  bar,
  stop,
}: Rendering & { bar: string; stop?: () => void }) {
  const pct =
    fraction === undefined ? undefined : Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  const what = full ? "Making the full video" : "Making a preview";
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {/* The sentence about a waiting change is read whole, so it wraps. */}
        <span className={queued ? "text-pretty" : "truncate"}>
          {what}
          {pct !== undefined && `, ${pct}%`}
          {queued && ". Your change will show when the render finishes."}
        </span>
        {stop && (
          <Button
            size="sm"
            variant="secondary"
            className="h-6 shrink-0 px-2 text-xs max-lg:h-10 pointer-coarse:h-10"
            aria-label="Stop making the full video"
            onClick={stop}
          >
            Stop
          </Button>
        )}
      </span>
      <span
        role="progressbar"
        aria-label={what}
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
