import type { Area, HandOp, Timeline } from "@mockingbird/wire";
import { type RefObject, useEffect, useState } from "react";
import { fit, showing } from "@/lib/pick";
import type { Kind } from "./inspector";
import { MarkButton } from "./mark";

/** What's selected, on the timeline or in the picture. The captions have no bar, so they're a kind of their own. */
export type Picked = { kind: Kind | "captions"; id: string };

/**
 * Changing a video by hand, as the timeline and the picture share it: one
 * selection, and one change at a time.
 */
export type Hand = {
  /** Whether the timeline's rows are open, which is where a selection's controls show. */
  open: boolean;
  setOpen: (open: boolean) => void;
  picked?: Picked;
  /** A change is being made. */
  busy: boolean;
  /** Nothing can be changed now: the agent is working, or a change is being made. */
  off: boolean;
  /** Why the last change wasn't made. */
  error?: string;
  /** Selects something in `video` and shows that video's timeline, or lets go of the selection. */
  pick: (video: string, to?: Picked) => void;
  edit: (video: string, ops: HandOp[]) => void;
};

// ponytail: the browser's own player controls take about this much of the player's foot, and their
// real height can't be read from the page. It goes once the player has controls of our own.
const CONTROLS = 72;

/**
 * What's in the picture where the player is (#387), each to select and to
 * drag. It lies over the player and takes no clicks itself: only the marks
 * do, so the player's own controls still work. A mark that isn't selected
 * stops where those controls begin.
 */
export function Picture(props: {
  player: RefObject<HTMLVideoElement | null>;
  /** The render that's showing. Each has a player of its own, to be measured again. */
  render: string;
  tl: Timeline;
  time: number;
  /** The selection, when it's in this video. */
  picked?: Picked;
  disabled: boolean;
  onPick: (to?: Picked) => void;
  onOps: (ops: HandOp[]) => void;
  /** A mark is being dragged, or has been let go. */
  onHold: (held: boolean) => void;
}) {
  // Where the picture is inside the player, which shows it whole with bars beside or above it.
  const [pic, setPic] = useState<Area & { foot: number }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new render is a new player in the same ref.
  useEffect(() => {
    const v = props.player.current;
    if (!v) return;
    // While a new render loads, its size isn't known, and the marks stay where the last one had them.
    const measure = () => {
      const el = { w: v.clientWidth, h: v.clientHeight };
      const at = fit(el, { w: v.videoWidth, h: v.videoHeight });
      if (at) setPic({ ...at, foot: el.h - CONTROLS - at.y });
    };
    const sized = new ResizeObserver(measure);
    sized.observe(v);
    // The picture's own size is known once the file's start has loaded, and may change after.
    v.addEventListener("loadedmetadata", measure);
    v.addEventListener("resize", measure);
    return () => {
      sized.disconnect();
      v.removeEventListener("loadedmetadata", measure);
      v.removeEventListener("resize", measure);
    };
  }, [props.player, props.render]);

  if (!pic) return null;
  const marks = showing(props.tl, props.time, pic.w / pic.h);
  if (marks.length === 0) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would take clicks meant for the player.
    <div
      role="group"
      aria-label="In the picture"
      data-picture
      className="pointer-events-none absolute"
      style={{ left: pic.x, top: pic.y, width: pic.w, height: pic.h }}
    >
      {marks.map((mark) => (
        <MarkButton
          key={mark.kind + mark.id}
          mark={mark}
          pic={pic}
          selected={props.picked?.kind === mark.kind && props.picked.id === mark.id}
          disabled={props.disabled}
          onPick={props.onPick}
          onOps={props.onOps}
          onHold={props.onHold}
        />
      ))}
    </div>
  );
}
