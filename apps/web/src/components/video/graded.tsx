import type { Grade, Timeline } from "@mockingbird/wire";
import { useState } from "react";
import { cropOf } from "@/lib/framing";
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
 * `framed` and `shape` (the render's timeline and its width over height)
 * crop the still as the render frames its clip, so a source reframed to
 * another shape shows as the render does (#620): the still sits in a box of
 * the render's shape, as large as fits, moved and scaled so the render's
 * window fills it.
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
  framed?: Timeline;
  shape?: number;
  controls: boolean;
}) {
  const [shot, setShot] = useState<{ src: string; a: number }>();
  const live = useLive(props.tl, props.time ?? 0, props.grade, !!props.playing);
  const src = props.compare ? props.before : props.graded;
  // The last image's aspect is only this one's once this one has loaded.
  const aspect = shot && shot.src === src ? shot.a : undefined;
  const still = !props.playing && !!props.graded && !!src;
  const moving = !!props.playing && live.ready;
  const r = props.shape;
  const view =
    props.framed && r && aspect && props.at !== undefined
      ? cropOf(props.framed, props.at, r, aspect)
      : undefined;
  // The whole frame, as most renders show it, stays on the video's own box.
  const crop = view && (view.w < 0.999 || view.h < 0.999) ? view : undefined;
  const img = (
    <img
      src={src}
      alt={props.compare ? "The frame as shot" : "The frame with the grade"}
      data-graded={props.compare ? "before" : "after"}
      className={crop ? "absolute max-w-none" : "relative size-full object-contain"}
      style={
        crop && {
          left: `${(-crop.x / crop.w) * 100}%`,
          top: `${(-crop.y / crop.h) * 100}%`,
          width: `${100 / crop.w}%`,
          height: `${100 / crop.h}%`,
        }
      }
      onLoad={(e) => {
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        if (w && h && src) setShot({ src, a: w / h });
      }}
    />
  );
  // The canvas stays while the tab is open, so its video and LUT are ready when play is pressed.
  if (!still && !live.on) return null;
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 bg-(--viewer)",
        !still && !moving && "invisible",
      )}
      style={{
        containerType: "size",
        ...(props.controls && { clipPath: "inset(0 0 40px 0)" }),
      }}
    >
      {live.on && (
        // Under a framed still it would show the source's shape beside it.
        <canvas
          ref={live.canvas}
          data-live
          className={cn("absolute inset-0 size-full object-contain", still && crop && "invisible")}
        />
      )}
      {still &&
        (crop && r ? (
          <div
            data-graded-frame
            className="absolute inset-0 m-auto overflow-hidden"
            style={{ width: `min(100cqw, ${r * 100}cqh)`, height: `min(100cqh, ${100 / r}cqw)` }}
          >
            {img}
          </div>
        ) : (
          img
        ))}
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
