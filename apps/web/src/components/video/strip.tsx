import type { Timeline } from "@mockingbird/wire";
import { Pause, Play } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useViewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { clock } from "@/lib/video";
import { tenths } from "./graded";
import { LABEL, ROW } from "./row";

const MAX_ZOOM = 32;
/** The seconds between the ruler's times: the least of these that leaves each one room. */
const STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];
/** The width of the rows' names, in px. */
const NAMES = 72;

/** The ruler's times on a video of `length` seconds with room for about `room` of them. */
export function ticks(length: number, room: number): number[] {
  const step = STEPS.find((s) => length / s <= room) ?? Math.ceil(length / room);
  // None in the last step, where the end says how long it all is.
  const n = Math.max(1, Math.floor(length / step));
  return Array.from({ length: n }, (_, i) => i * step);
}

/** How far in a thread's video was zoomed, and where it was scrolled to: the timeline and the grading pages show it the same. */
let left = { of: "", zoom: 1, scroll: 0 };

/**
 * The video from start to end: a ruler with play and the time, and
 * the rows under it (`children`), the clips' first. The playhead runs through
 * all of it. The timeline and the grading pages draw the same one, so a clip
 * is in the same place on each. Ctrl or Cmd with the wheel zooms it. Give it
 * the video's name as its `key`: another video starts zoomed out.
 */
export function Strip(props: {
  /** The thread's id: two of them can hold the same video. */
  thread: string;
  tl: Timeline;
  time: number;
  player?: RefObject<HTMLVideoElement | null>;
  onSeek: (seconds: number) => void;
  /** Plays or pauses; missing with nothing rendered to play. */
  onPlay?: () => void;
  /** In the dock, which has room for more times on the ruler. */
  dock?: boolean;
  children: ReactNode;
}) {
  const { tl, time } = props;
  const { playing } = useViewer();
  const of = `${props.thread}\n${tl.name}`;
  const [zoom, setZoom] = useState(() => (left.of === of ? left.zoom : 1));
  const scroller = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: where it was is put back once, as it opens.
  useLayoutEffect(() => {
    if (scroller.current && left.of === of) scroller.current.scrollLeft = left.scroll;
  }, []);
  const keep = () => {
    left = { of, zoom, scroll: scroller.current?.scrollLeft ?? 0 };
  };
  useEffect(keep);
  /** Where a zoom is anchored: the share of the rows under the pointer, and how far in from the left edge it is. */
  const anchor = useRef<{ share: number; inset: number }>(undefined);

  // Ctrl or Cmd with the wheel zooms about the pointer. It's a native listener because a React
  // one is passive and can't stop the page zooming.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      // The share is of a row, not of the whole width, which has the rows' names in it (#957).
      const row = el.querySelector('[data-row="Clips"]')?.getBoundingClientRect();
      if (!row?.width) return;
      const inset = e.clientX - el.getBoundingClientRect().left;
      anchor.current = { share: (e.clientX - row.left) / row.width, inset };
      setZoom((z) => Math.min(Math.max(z * Math.exp(-e.deltaY * 0.01), 1), MAX_ZOOM));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs when the zoom has been drawn.
  useLayoutEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector('[data-row="Clips"]')?.getBoundingClientRect();
    if (el && row && anchor.current) {
      const left = row.left - el.getBoundingClientRect().left + el.scrollLeft;
      el.scrollLeft = left + anchor.current.share * row.width - anchor.current.inset;
    }
    anchor.current = undefined;
  }, [zoom]);
  // Zoomed in and playing, the view turns a page as the playhead passes its right edge (#569).
  // Only from inside the view: one the person scrolled away from the playhead stays where it is.
  const was = useRef(time);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it follows the playhead, and reads the rest as it is then.
  useEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector('[data-row="Clips"]');
    const before = was.current;
    was.current = time;
    if (!el || !row || zoom <= 1 || props.player?.current?.paused !== false) return;
    const box = row.getBoundingClientRect();
    const x = (t: number) =>
      box.left - el.getBoundingClientRect().left + el.scrollLeft + (t / tl.length) * box.width;
    const edge = el.scrollLeft + el.clientWidth;
    // A tenth of the view stays behind it, clear of the names, so what just played is still in sight.
    if (x(before) <= edge && x(time) > edge)
      el.scrollLeft = x(time) - NAMES - (el.clientWidth - NAMES) / 10;
  }, [time]);

  const seekTo = (e: MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    props.onSeek(share * tl.length);
  };

  return (
    <div
      ref={scroller}
      className="shrink-0 overflow-x-auto"
      onScroll={keep}
      data-zoom={zoom.toFixed(2)}
      // Zoomed, the names go over the playhead, which can be scrolled along under them. At the
      // start they go under it, so all of it shows at 0:00.
      style={{ "--names": zoom > 1 ? 30 : 10 } as CSSProperties}
    >
      <div className="relative grid gap-2" style={{ width: `${zoom * 100}%` }}>
        <div className={cn(ROW, "-mb-2")}>
          <span className={cn(LABEL, "flex")}>
            {/* The button is under its icon and the time, so its name isn't a new one each tenth. */}
            <span
              className={cn(
                "relative -ml-1 flex h-6 items-center gap-0.5 px-1 text-(length:--text-label) tabular-nums max-lg:h-8 pointer-coarse:h-8 [&_svg]:size-3 [&_svg]:fill-current [&>:not(button)]:pointer-events-none [&>:not(button)]:relative",
                props.onPlay ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <button
                type="button"
                aria-label={playing ? "Pause" : "Play"}
                title={`${playing ? "Pause" : "Play"} (Space)`}
                disabled={!props.onPlay}
                onClick={props.onPlay}
                className="absolute inset-0 rounded-sm outline-none enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
              <span className="tracking-tight">{tenths(time)}</span>
            </span>
          </span>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the arrows step the player from the keyboard. */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
          <div
            data-ruler
            className="relative cursor-pointer touch-pan-y select-none overflow-hidden text-(length:--text-label) text-muted-foreground tabular-nums"
            onClick={seekTo}
            // Dragged along, it takes the playhead with it, past its own edges too.
            onPointerDown={(e) => e.button === 0 && e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seekTo(e)}
          >
            {/* An hour's times are wider. */}
            {ticks(tl.length, ((props.dock ? 7 : 4) - (tl.length < 3600 ? 0 : 2)) * zoom).map(
              (t) => (
                <span
                  key={t}
                  className="absolute top-1/2 flex h-4 -translate-y-1/2 items-center border-l pl-1.5"
                  style={{ left: `${(t / tl.length) * 100}%` }}
                >
                  {clock(t)}
                </span>
              ),
            )}
            <span data-end className="absolute inset-y-0 right-1.5 flex items-center">
              {clock(tl.length)}
            </span>
          </div>
        </div>
        {props.children}
        {/* As wide as the clips and a little more at the start, where all of its head shows. At the
            end the head is cut in half there, or it would make the row scroll. */}
        <div
          className="pointer-events-none absolute inset-y-0 right-0 left-16 z-20 overflow-x-clip pl-2"
          aria-hidden
        >
          <div className="relative h-full">
            <span
              data-playhead
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-destructive before:absolute before:top-0 before:left-1/2 before:h-2 before:w-2.5 before:-translate-x-1/2 before:rounded-t-xs before:rounded-b-full before:bg-destructive"
              style={{ left: `${Math.min(100, Math.max(0, (time / tl.length) * 100))}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
