import type { Output, Thread } from "@mockingbird/wire";
import { Check, ChevronDown, CircleAlert, Film, LoaderCircle, RotateCw } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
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
import { TimelineView } from "./timeline";
import { Versions } from "./versions";

const PREVIEW = "Render a quick preview of the video.";

/** The video beside the conversation: what it rendered, its timeline, and what each version changed. */
export function VideoPanel(props: { thread: Thread; state: VideoState; className?: string }) {
  const { thread, state } = props;
  const { video, error } = state;
  const w = useWorkspace();
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const seek = (seconds: number) => {
    if (player.current) player.current.currentTime = seconds;
    setTime(seconds);
  };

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
            <Player
              outputs={video.outputs}
              player={player}
              onTime={setTime}
              running={thread.running}
              onRender={() => w.run(() => w.t.send(thread.id, { text: PREVIEW }))}
            />
            <TimelineView
              timelines={video.timelines}
              time={time}
              onSeek={video.outputs.length ? seek : undefined}
            />
            <Versions thread={thread} video={video} reload={state.reload} />
          </>
        )}
      </div>
    </section>
  );
}

function Player(props: {
  outputs: Output[];
  player: RefObject<HTMLVideoElement | null>;
  onTime: (seconds: number) => void;
  running: boolean;
  onRender: () => void;
}) {
  const { outputs } = props;
  const newest = outputs[0]?.name;
  // A pick lasts until a newer render arrives, which then plays instead.
  const [pick, setPick] = useState<{ name: string; newest?: string }>();
  const shown =
    (pick?.newest === newest && outputs.find((o) => o.name === pick?.name)) || outputs[0];

  if (!shown) {
    return (
      <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-lg bg-neutral-900 px-6 text-center text-neutral-300">
        <Film className="size-7 text-neutral-500" aria-hidden />
        <p className="max-w-xs text-sm text-balance">
          Your video will show here once the agent renders it.
        </p>
        <Button
          size="sm"
          variant="secondary"
          disabled={props.running}
          title={props.running ? "Wait for the agent to finish." : undefined}
          onClick={props.onRender}
        >
          Render a preview
        </Button>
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
      <div className="overflow-hidden rounded-lg bg-neutral-950">
        {/* biome-ignore lint/a11y/useMediaCaption: the agent's renders carry their captions burned in. */}
        <video
          key={shown.url + shown.name}
          ref={props.player}
          src={shown.url || undefined}
          controls
          preload="metadata"
          aria-label={shown.draft ? "Preview" : "Final video"}
          className="mx-auto block max-h-[min(50vh,28rem)] w-full object-contain"
          onLoadedMetadata={(e) => props.onTime(e.currentTarget.currentTime)}
          onPlay={(e) => follow(e.currentTarget)}
          onSeeked={(e) => props.onTime(e.currentTarget.currentTime)}
        />
      </div>
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{shown.draft ? "Preview" : "Final"}</span>
        <span aria-hidden>·</span>
        <span className="truncate">{ago(shown.at)}</span>
        {outputs.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground">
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
      </div>
    </div>
  );
}
