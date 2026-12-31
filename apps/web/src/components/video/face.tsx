import type { Bar, Timeline } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { memo } from "react";
import { stretchOf } from "@/lib/wave";
import type { Kind } from "./inspector";
import { Wave } from "./wave";

/** What a row of the timeline holds: a clip's voice has its own under the clips. */
export type Track = Kind | "voice" | "captions";

/**
 * How a bar looks on the timeline, over all of its parent, whose `data-kind` gives its colour
 * (tracks.css): its name on a strip along the top, with its picture or its sound under that. A
 * clip that comes in over the one before is cut along a slant there, so both show; its voice isn't,
 * which would tear the wave, but has the two lines of a crossfade over it.
 */
export const Face = memo(function Face(props: {
  bar: Bar;
  tl: Timeline;
  kind: Track;
  on: boolean;
  /** Missing on a voice, whose wave has all the height. */
  name?: string;
}) {
  const { bar, tl, kind, name } = props;
  const sounds = kind === "voice" || kind === "sound";
  const { start, length } = kind === "voice" ? stretchOf(bar, kind, tl) : bar;
  const share = (seconds: number) => `${Math.min(1, Math.max(0, seconds / length)) * 100}%`;
  const over = share(bar.over ?? 0);
  const cut = !!bar.over && kind !== "voice";
  const speed = kind === "clip" && bar.speed && bar.speed !== 1 ? fast(bar.speed) : undefined;
  return (
    <span className="face" data-on={props.on || undefined} data-gone={bar.missing && ""}>
      <span
        className="face-body"
        style={cut ? { clipPath: `polygon(${over} 0, 100% 0, 100% 100%, 0 100%)` } : undefined}
      >
        {bar.still && kind !== "voice" && (
          <span
            className="face-under bg-[length:auto_100%] bg-repeat-x"
            style={{ backgroundImage: `url("${bar.still}")` }}
          />
        )}
        {name !== undefined && (
          <span className="face-name" style={bar.over ? { paddingLeft: over } : undefined}>
            {/* It stays in sight as the rows are scrolled along under it. */}
            <span className="sticky left-(--track-w) flex max-w-full min-w-0 items-center gap-1.5 pr-1 pl-2">
              {bar.missing && (
                <CircleAlert className="size-3 shrink-0 text-destructive" aria-hidden />
              )}
              {/* The space is for what reads the words out: "Last word 2x". */}
              <span className="truncate">{name}</span>{" "}
              {speed && <span className="shrink-0 font-semibold tabular-nums">{speed}</span>}
            </span>
          </span>
        )}
        {sounds && (
          <span className="face-wave">
            <Wave bar={bar} tl={tl} kind={kind} />
          </span>
        )}
        {!!bar.over && (
          <span
            data-over
            className={cut ? "face-over" : "face-over face-cross"}
            // A voice heard before its picture has the crossfade where the pictures do.
            style={{ left: share(bar.start - start), width: over }}
          />
        )}
      </span>
    </span>
  );
});

/** A clip's speed: 2 → "2x". */
export const fast = (speed: number) => `${Number(speed.toFixed(2))}x`;
