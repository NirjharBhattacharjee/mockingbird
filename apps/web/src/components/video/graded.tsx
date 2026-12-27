import type { Area, Grade, Timeline } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { viewsOf, whole } from "@/lib/framing";
import { cn } from "@/lib/utils";
import { clock } from "@/lib/video";
import { useLive } from "../colour/live";

/** Timeline seconds to a tenth: 61.5 → "1:01.5". */
export const tenths = (s: number) => {
  const t = Math.round(s * 10);
  return `${clock(Math.floor(t / 10))}.${t % 10}`;
};

type Still = { src: string; at?: number; compare?: boolean };

/**
 * `want` once its picture has loaded, and the last one until then; nothing when nothing is wanted.
 * An `<img>` given a new address has no picture until it loads, and the still can't be framed
 * before its size is known: shown early it read black, or as the whole unframed source (#811).
 * The loaded image is kept with it, so the `<img>` finds it in memory and never waits.
 * A new moment of the picture already up needs no loading.
 */
function useLoaded(want: Still | undefined) {
  const [shown, setShown] = useState<Still & { image: HTMLImageElement }>();
  const { src, at, compare } = want ?? {};
  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` alone loads nothing new.
  useEffect(() => {
    if (!src) return setShown(undefined);
    let gone = false;
    const image = new Image();
    image.src = src;
    // One that can't be read leaves the last good picture up.
    image.decode().then(
      () => !gone && setShown({ src, at, compare, image }),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [src, compare]);
  return shown && shown.src === src ? { ...shown, at } : shown;
}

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
 * window fills it. A split's still is its two halves, each its area (#633).
 * The live view is drawn in the render's shape too, framed at each frame's moment.
 * A new still takes the last one's place, its framing and badge with it, once it has loaded.
 */
export function Graded(props: {
  graded?: string;
  before?: string;
  compare?: boolean;
  at?: number;
  plain?: boolean;
  playing?: boolean;
  rate?: number;
  grade?: Grade;
  tl?: Timeline;
  time?: number;
  framed?: Timeline;
  shape?: number;
  controls: boolean;
}) {
  const r = props.shape;
  const framed = props.framed;
  // What the render shows at a moment, for a source of width over height `a`; the live view asks each frame.
  const viewsAt = (at: number, a: number) => (framed && r ? viewsOf(framed, at, r, a) : undefined);
  const live = useLive(
    props.tl,
    props.time ?? 0,
    props.grade,
    !!props.playing,
    viewsAt,
    r,
    props.rate,
  );
  const src = props.graded && (props.compare ? props.before : props.graded);
  const shot = useLoaded(src ? { src, at: props.at, compare: props.compare } : undefined);
  const still = !props.playing && !!src && !!shot;
  const moving = !!props.playing && live.ready;
  const all =
    shot && shot.at !== undefined
      ? viewsAt(shot.at, shot.image.naturalWidth / shot.image.naturalHeight)
      : undefined;
  // The whole frame, as most renders show it, stays on the video's own box.
  const views = all && !whole(all) ? all : undefined;
  const img = (crop?: Area, key?: number) => (
    <img
      key={key}
      src={shot?.src}
      alt={shot?.compare ? "The frame as shot" : "The frame with the grade"}
      data-graded={shot?.compare ? "before" : "after"}
      className={crop ? "absolute max-w-none" : "relative size-full object-contain"}
      style={
        crop && {
          left: `${(-crop.x / crop.w) * 100}%`,
          top: `${(-crop.y / crop.h) * 100}%`,
          width: `${100 / crop.w}%`,
          height: `${100 / crop.h}%`,
        }
      }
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
        // Drawn in the render's shape, so it fits the same box as a framed still.
        <canvas ref={live.canvas} data-live className="absolute inset-0 size-full object-contain" />
      )}
      {still &&
        (views && r ? (
          <div
            data-graded-frame
            className="absolute inset-0 m-auto"
            style={{
              width: `min(100cqw, ${r * 100}cqh)`,
              height: `min(100cqh, ${100 / r}cqw)`,
              background: views[0]?.around,
            }}
          >
            {views.map((v, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a view's place is its index.
                key={i}
                className="absolute overflow-hidden"
                style={{
                  left: `${v.box.x * 100}%`,
                  top: `${v.box.y * 100}%`,
                  width: `${v.box.w * 100}%`,
                  height: `${v.box.h * 100}%`,
                }}
              >
                {img(v.crop)}
              </div>
            ))}
          </div>
        ) : (
          img()
        ))}
      <span
        className="absolute top-2 left-2 rounded-sm bg-background/80 px-1.5 py-0.5 text-(length:--text-label) font-medium text-foreground"
        title={moving ? "Colour only: no captions or grain until it's paused." : undefined}
      >
        {!moving && shot?.compare
          ? "As shot"
          : props.plain
            ? "Ungraded"
            : moving
              ? "Live"
              : "Graded"}
        {!moving && shot?.at !== undefined && <span data-graded-at> · {tenths(shot.at)}</span>}
      </span>
    </div>
  );
}
