import type { Grade, Timeline } from "@mockingbird/wire";
import { cn } from "@/lib/utils";
import { clock } from "@/lib/video";
import { useLive } from "../colour/live";

/** Timeline seconds to a tenth: 61.5 → "1:01.5". */
const tenths = (s: number) => `${clock(Math.floor(s))}.${Math.round(s * 10) % 10}`;

/**
 * The colour tab's still over the video while that tab is open and the
 * video is paused: the engine's graded frame, or the frame as shot while
 * compare is held, and the moment it's of. It takes the video's own box,
 * so each graded pixel sits on the video's, and over the player's controls
 * (`controls`) its bottom strip is cut away and the pointer goes through,
 * so play and scrub still work. Neither set, there's nothing over the video.
 * `plain` is a clip with no grade, which the badge says. While it plays, the
 * live view (`tl` at `time` through `grade`'s LUT) takes the still's place,
 * once it has drawn a frame; until then, or without one, the video shows.
 */
export function Graded(props: {
  graded?: string;
  before?: string;
  compare?: boolean;
  at?: number;
  plain?: boolean;
  playing?: boolean;
  grade?: Grade;
  tl?: Timeline;
  time?: number;
  controls: boolean;
}) {
  const live = useLive(props.tl, props.time ?? 0, props.grade, !!props.playing);
  const src = props.compare ? props.before : props.graded;
  const still = !props.playing && !!props.graded && !!src;
  const moving = !!props.playing && live.ready;
  // The canvas stays while the tab is open, so its video and LUT are ready when play is pressed.
  if (!still && !live.on) return null;
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 bg-(--viewer)",
        !still && !moving && "invisible",
      )}
      style={props.controls ? { clipPath: "inset(0 0 40px 0)" } : undefined}
    >
      {live.on && (
        <canvas ref={live.canvas} data-live className="absolute inset-0 size-full object-contain" />
      )}
      {still && (
        <img
          src={src}
          alt={props.compare ? "The frame as shot" : "The frame with the grade"}
          data-graded={props.compare ? "before" : "after"}
          className="relative size-full object-contain"
        />
      )}
      <span
        className="absolute top-2 left-2 rounded-sm bg-background/80 px-1.5 py-0.5 text-(length:--text-label) font-medium tracking-[0.04em] text-foreground uppercase"
        title={moving ? "Colour only: no captions or grain until it's paused." : undefined}
      >
        {!moving && props.compare
          ? "As shot"
          : props.plain
            ? "Ungraded"
            : moving
              ? "Live"
              : "Graded"}
        {!moving && props.at !== undefined && <span data-graded-at> · {tenths(props.at)}</span>}
      </span>
    </div>
  );
}
