import type { Timeline } from "@mockingbird/wire";
import { onBar } from "@/lib/on-bar";
import { cn } from "@/lib/utils";
import { blocks } from "@/lib/video";
import { stretchOf } from "@/lib/wave";
import { Face } from "./face";
import { Head, LANE, ROW } from "./row";

/**
 * Each clip's voice, where it's heard: under its picture, but for a J or an L cut. A press on one
 * selects its clip and moves the player there. It's a pointer's shortcut and nothing else, hidden
 * from a screen reader and not a stop for Tab: both meet each clip once, on its own row.
 */
export function Voice(props: {
  tl: Timeline;
  /** Its badge, in the dock. */
  badge?: string;
  onSeek: (seconds: number) => void;
  picked?: string;
  onPick: (id: string) => void;
}) {
  const { tl } = props;
  const heard = tl.clips.map((c) => ({ ...c, ...stretchOf(c, "voice", tl) }));
  const own = new Map(tl.clips.map((c) => [c.id, c]));
  return (
    <div className={ROW} aria-hidden>
      <Head badge={props.badge}>Voice</Head>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut, as above. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        className={cn(LANE, "h-14 max-lg:h-11")}
        data-row="Voice"
        data-kind="voice"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const id = (e.target as Element).closest<HTMLElement>("[data-voice]")?.dataset.voice;
          const clip = tl.clips.find((c) => c.id === id);
          if (clip) props.onPick(clip.id);
          const at = ((e.clientX - box.left) / box.width) * tl.length;
          // One heard before or after it's seen can be listened to there, out of its own picture.
          props.onSeek(clip?.heard ? at : onBar(clip, at));
        }}
      >
        {blocks(heard, tl.length).map(({ bar, left, width }) => (
          <span
            key={bar.id}
            data-voice={bar.id}
            title={bar.label}
            className="absolute inset-y-0 min-w-1"
            style={{ left: `${left}%`, width: `${width}%` }}
          >
            <Face bar={own.get(bar.id) ?? bar} tl={tl} kind="voice" on={bar.id === props.picked} />
          </span>
        ))}
      </div>
    </div>
  );
}
