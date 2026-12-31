import type { Area, Grade, Timeline } from "@mockingbird/wire";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { viewsOf, whole } from "@/lib/framing";
import type { Held } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { clock } from "@/lib/video";
import { useLive } from "../colour/live";
import { across, Handle } from "./compare";

/** Timeline seconds to a tenth: 61.5 → "1:01.5". */
export const tenths = (s: number) => {
  const t = Math.round(s * 10);
  return `${clock(Math.floor(t / 10))}.${t % 10}`;
};

/** A still, and the frame as shot to wipe it with (`before`), when it's asked for. */
type Still = { src: string; at?: number; compare?: Held; before?: string };

/** Before and after in one picture: how far across the line is, in percent, and who had the keyboard. */
export type Wiping = {
  at: number;
  onAt: (at: number) => void;
  /** The line had the keyboard when it went, and nothing has taken it since. */
  held: RefObject<boolean>;
};

/** The picture at `src`, once it can be drawn. */
const load = async (src: string) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
};

/**
 * `want` once its picture has loaded, and the last one until then; nothing when nothing is wanted.
 * An `<img>` given a new address has no picture until it loads, and the still can't be framed
 * before its size is known: shown early it read black, or as the whole unframed source (#811).
 * The loaded image is kept with it, so the `<img>` finds it in memory and never waits.
 * A new moment of the picture already up needs no loading. A still to be wiped comes with its other
 * side, so the two are always of one moment, or without it when that one can't be read.
 */
function useLoaded(want: Still | undefined) {
  const [shown, setShown] = useState<
    Still & { image: HTMLImageElement; under?: HTMLImageElement }
  >();
  const { src, at, compare, before } = want ?? {};
  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` alone loads nothing new.
  useEffect(() => {
    if (!src) return setShown(undefined);
    let gone = false;
    // One that's up already isn't asked for again: the frame as shot stays through every move of a grade.
    const get = async (want: string) =>
      (want === shown?.src && shown.image) || (want === shown?.before && shown.under) || load(want);
    // One that can't be read leaves the last good picture up.
    Promise.all([get(src), before ? get(before).catch(() => undefined) : undefined]).then(
      ([image, under]) => !gone && setShown({ src, at, compare, before, image, under }),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [src, compare, before]);
  return shown && shown.src === src ? { ...shown, at } : shown;
}

/**
 * The colour tab's still over the video while that tab is open and the
 * video is paused: the engine's graded frame, or the frame as shot while
 * compare is held, or as it was before the agent, and the moment it's of. It takes the video's own box,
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
 * `wipe` is before and after in one picture, either side of a line that's dragged across: as shot on
 * its left, graded on its right. Only the line takes the pointer, so a click on the picture still plays the video.
 */
export function Graded(props: {
  graded?: string;
  before?: string;
  agent?: { src: string; at: number };
  compare?: Held;
  at?: number;
  plain?: boolean;
  playing?: boolean;
  rate?: number;
  grade?: Grade;
  tl?: Timeline;
  time?: number;
  framed?: Timeline;
  shape?: number;
  wipe?: Wiping;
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
  // Held before that picture has come, the graded one stays.
  const agent = props.compare === "agent" ? props.agent : undefined;
  const compare = agent ? "agent" : props.compare === "shot" ? "shot" : undefined;
  const src =
    props.graded && (agent ? agent.src : compare === "shot" ? props.before : props.graded);
  const shot = useLoaded(
    src
      ? {
          src,
          at: agent ? agent.at : props.at,
          compare,
          before: props.wipe && !compare ? props.before : undefined,
        }
      : undefined,
  );
  const still = !props.playing && !!src && !!shot;
  const moving = !!props.playing && live.ready;
  const all =
    shot && shot.at !== undefined
      ? viewsAt(shot.at, shot.image.naturalWidth / shot.image.naturalHeight)
      : undefined;
  // The whole frame, as most renders show it, stays on the video's own box.
  const views = all && !whole(all) ? all : undefined;
  const wiped = still && !shot.compare && shot.before && shot.under ? props.wipe : undefined;
  const img = (src: string | undefined, what: Held | undefined, crop?: Area, key?: number) => (
    <img
      key={key}
      src={src}
      alt={
        what === "agent"
          ? "The frame before the agent's change"
          : what
            ? "The frame as shot"
            : "The frame with the grade"
      }
      data-graded={what === "agent" ? "agent" : what ? "before" : "after"}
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
  /** A still as the render frames it. */
  const framedStill = (src: string | undefined, what?: Held) =>
    views && r ? (
      <div
        data-graded-frame
        className="absolute inset-0 m-auto"
        style={{ ...fit(r), background: views[0]?.around }}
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
            {img(src, what, v.crop)}
          </div>
        ))}
      </div>
    ) : (
      img(src, what)
    );
  const when = !moving && shot?.at !== undefined && (
    <span data-graded-at className={wiped ? "@max-[20rem]:hidden" : undefined}>
      {" "}
      · {tenths(shot.at)}
    </span>
  );
  const name = props.plain ? "Ungraded" : "Graded";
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
      {wiped && shot ? (
        <Sides
          // The picture's own shape, so the line goes across the picture and not the bars beside it.
          ratio={views && r ? r : shot.image.naturalWidth / shot.image.naturalHeight}
          {...wiped}
          before={
            <>
              {framedStill(shot.before, "shot")}
              <Badge className="left-2">As shot</Badge>
            </>
          }
          after={
            <>
              {framedStill(shot.src)}
              <Badge className="right-2">
                {name}
                {when}
              </Badge>
            </>
          }
        />
      ) : (
        <>
          {still && framedStill(shot.src, shot.compare)}
          <Badge
            className="left-2"
            title={moving ? "Colour only: no captions or grain until it's paused." : undefined}
          >
            {!moving && shot?.compare
              ? shot.compare === "agent"
                ? "Before the agent"
                : "As shot"
              : moving && !props.plain
                ? "Live"
                : name}
            {when}
          </Badge>
        </>
      )}
    </div>
  );
}

/** As large as fits in the player, `ratio` wide for its height. */
const fit = (ratio: number) => ({
  width: `min(100cqw, ${ratio * 100}cqh)`,
  height: `min(100cqh, ${100 / ratio}cqw)`,
});

/** What the picture under it is, at its top. */
const Badge = (props: { className: string; title?: string; children: ReactNode }) => (
  <span
    className={cn(
      "absolute top-2 rounded-sm bg-background/80 px-1.5 py-0.5 text-(length:--text-label) font-medium whitespace-nowrap text-foreground",
      props.className,
    )}
    title={props.title}
  >
    {props.children}
  </span>
);

/**
 * `before` left of a line `at` percent across, and `after` right of it. The line is dragged by its
 * handle. When it goes, as the video plays or it's all held as shot, the keyboard goes from it to the
 * video, whose keys work on, and comes back with it unless it was taken anywhere meanwhile.
 */
function Sides(props: Wiping & { ratio: number; before: ReactNode; after: ReactNode }) {
  const { at, onAt, held } = props;
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const line = handle.current;
    if (held.current) line?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement !== line) return;
      line?.closest("[data-frame]")?.querySelector("video")?.focus({ preventScroll: true });
      held.current = true;
      const taken = () => {
        held.current = false;
      };
      for (const e of ["focusin", "pointerdown"])
        document.addEventListener(e, taken, { once: true, capture: true });
    };
  }, [held]);
  const to = (x: number) => {
    const next = across(box.current, x);
    if (next !== undefined) onAt(next);
  };
  return (
    <div
      ref={box}
      data-wipe
      className="absolute inset-0 m-auto"
      // The names on it go by its own width, which may be a good deal less than the player's.
      style={{ ...fit(props.ratio), containerType: "inline-size" }}
    >
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
        {props.before}
      </div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${at}%)` }}>
        {props.after}
      </div>
      <Handle
        ref={handle}
        at={at}
        onAt={onAt}
        className="pointer-events-auto cursor-ew-resize touch-none pointer-coarse:w-10"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          // So that no browser takes the drag for one that selects words. The press then gives no focus.
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          to(e.clientX);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && to(e.clientX)}
        // The last move is drawn a frame late. The release is drawn at once, where the pointer let go (#930).
        onPointerUp={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && to(e.clientX)}
      />
    </div>
  );
}
