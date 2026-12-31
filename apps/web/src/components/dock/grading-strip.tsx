import type { Bar, Timeline } from "@mockingbird/wire";
import { useRef } from "react";
import type { Editor } from "@/lib/editor";
import type { useGrading } from "@/lib/grade-draft";
import { spanOf } from "@/lib/hand";
import { useTimelineKeys } from "@/lib/keys";
import { Row } from "../video/row";
import { Strip } from "../video/strip";
import type { InDock } from "./colour-tab";

const NOTHING = () => {};

/**
 * The timeline's clips over a grading page, in the place they have there:
 * the one being graded outlined, a full dot on each graded one, a hollow
 * one on each with a grade not saved yet and a plus on each the agent changed. They can't be moved or cut here.
 */
export function GradingStrip(props: {
  e: Editor;
  s: ReturnType<typeof useGrading>;
  tl: Timeline;
  clip: Bar;
  dock: InDock;
  agent: Set<string>;
}) {
  const { e, s, clip, dock } = props;
  const tl = { ...props.tl, length: spanOf(props.tl) };
  const root = useRef<HTMLDivElement>(null);
  useTimelineKeys(
    {
      tl,
      time: e.time,
      player: e.player,
      onPlay: dock.onPlay ?? NOTHING,
      onSeek: e.seek,
      working: false,
      saving: false,
      say: NOTHING,
      root,
    },
    "",
  );
  return (
    // The shadow of the cut goes over the rows' names, which are painted to hide what scrolls by.
    <div
      ref={root}
      className="well relative isolate shrink-0 py-0.5 shadow-none after:pointer-events-none after:absolute after:inset-0 after:z-40 after:shadow-(--cut)"
    >
      <Strip
        key={tl.name}
        thread={e.thread.id}
        tl={tl}
        time={e.time}
        player={e.player}
        onSeek={e.seek}
        onPlay={dock.onPlay}
        dock
      >
        <Row
          name="Clips"
          tl={tl}
          bars={tl.clips}
          onSeek={e.seek}
          onPick={dock.onClip}
          grading={{
            clip: clip.id,
            mark: (c) => (s.unsavedIds.has(c.id) ? "unsaved" : c.grade ? "saved" : undefined),
            agent: props.agent,
          }}
        />
      </Strip>
    </div>
  );
}
