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
import { mostZoom } from "@/lib/tracks";
import { useViewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { clock } from "@/lib/video";
import { tenths } from "./graded";
import { LABEL, ROW } from "./row";
import { Tools } from "./tools";

/** The seconds between the ruler's times: the least of these that leaves each one room. */
const STEPS = [
  0.1, 0.2, 0.5, 1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600,
];
/**
 * The ruler's times on a video of `length` seconds with room for about `room` of them; with `from`
 * and `to`, shares of it, only those there. `ended` says how long it all is at the ruler's end.
 */
export function ticks(length: number, room: number, from = 0, to = 1, ended = true): number[] {
  const step = STEPS.find((s) => length / s <= room) ?? Math.ceil(length / room);
  // None in the last step where the end has a time of its own, else none too near it to be read.
  const n = Math.max(1, ended ? Math.floor(length / step) : Math.ceil(length / step - 0.35));
  const first = Math.min(n, Math.max(0, Math.floor((from * length) / step)));
  const last = Math.min(n, Math.ceil((to * length) / step));
  // Rounded, since three tenths of a second add up to a little more.
  return Array.from(
    { length: Math.max(0, last - first) },
    (_, i) => Math.round((first + i) * step * 10) / 10,
  );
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
  /**
   * On the Timeline tab: the Split button of the bar over the rows. The bar has play, the time and
   * how long it all is too, so the ruler doesn't. The rows then scroll up and down under it.
   */
  split?: ReactNode;
  /** Said under the rows there. */
  under?: ReactNode;
  children: ReactNode;
}) {
  const { tl, time, split } = props;
  const { playing } = useViewer();
  const of = `${props.thread}\n${tl.name}`;
  const [zoom, setZoom] = useState(() => (left.of === of ? left.zoom : 1));
  const scroller = useRef<HTMLDivElement>(null);
  const most = mostZoom(tl.length);
  const within = (z: number) => Math.min(Math.max(z, 1), most);
  /** Which view's width of the strip is in sight, counted from its start: the ruler has times only round it. */
  const [page, setPage] = useState(0);
  /** With tracks out of sight below, how tall the scrollbar under them is. */
  const [more, setMore] = useState<number>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: where it was is put back once, as it opens.
  useLayoutEffect(() => {
    if (scroller.current && left.of === of) scroller.current.scrollLeft = left.scroll;
  }, []);
  const keep = () => {
    const el = scroller.current;
    left = { of, zoom, scroll: el?.scrollLeft ?? 0 };
    setPage(el?.clientWidth ? Math.floor(el.scrollLeft / el.clientWidth) : 0);
    const under = el ? el.scrollHeight - el.clientHeight - el.scrollTop : 0;
    setMore(el && under > 4 ? el.offsetHeight - el.clientHeight : undefined);
  };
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
      setZoom((z) => Math.min(Math.max(z * Math.exp(-e.deltaY * 0.01), 1), most));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [most]);
  /** A zoom from the bar is about the playhead, or the middle of the view with that out of sight. */
  const zoomTo = (to: number) => {
    const el = scroller.current;
    const row = el?.querySelector('[data-row="Clips"]')?.getBoundingClientRect();
    if (!el || !row?.width) return;
    const view = el.getBoundingClientRect();
    const start = row.left + el.scrollLeft;
    const head = row.left + (time / tl.length) * row.width;
    const x = head >= start && head <= view.right ? head : (start + view.right) / 2;
    anchor.current = { share: (x - row.left) / row.width, inset: x - view.left };
    setZoom(within(to));
  };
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
  // Once the zoom has scrolled it, and before it's painted, so the ruler never blinks empty. After
  // that as it's scrolled, and as it or what's in it changes size.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keep` is new each time, and only these change what it keeps.
  useLayoutEffect(() => {
    keep();
    const el = scroller.current;
    if (!el) return;
    const sized = new ResizeObserver(keep);
    sized.observe(el);
    if (el.firstElementChild) sized.observe(el.firstElementChild);
    return () => sized.disconnect();
  }, [zoom, of]);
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
    const names = box.left - el.getBoundingClientRect().left + el.scrollLeft;
    const x = (t: number) => names + (t / tl.length) * box.width;
    const edge = el.scrollLeft + el.clientWidth;
    // A tenth of the view stays behind it, clear of the names, so what just played is still in sight.
    if (x(before) <= edge && x(time) > edge)
      el.scrollLeft = x(time) - names - (el.clientWidth - names) / 10;
  }, [time]);

  const seekTo = (e: MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    props.onSeek(share * tl.length);
  };

  // An hour's times are wider.
  const room = ((props.dock ? 7 : 4) - (tl.length < 3600 ? 0 : 2)) * zoom;
  const times = ticks(tl.length, room, (page - 1) / zoom, (page + 3) / zoom, !split);
  /** Zoomed in as far as parts of a second. */
  const fine = times.some((t) => t % 1);
  const rows = (
    <div
      ref={scroller}
      // What Tab goes to is scrolled clear of the names, and of the ruler.
      className={cn(
        "scroll-pl-(--track-w)",
        split ? "tracks size-full scroll-pt-5.5 overflow-auto" : "shrink-0 overflow-x-auto",
      )}
      onScroll={keep}
      data-tracks={split ? "" : undefined}
      data-zoom={zoom.toFixed(2)}
      // Zoomed, the names go over the playhead, which can be scrolled along under them. At the
      // start they go under it, so all of it shows at 0:00.
      style={{ "--names": zoom > 1 ? 30 : 10 } as CSSProperties}
    >
      {/* A column and not a grid, whose cells would hold what's sticky to their own height. */}
      <div
        className={cn("relative flex flex-col", !split && "gap-2")}
        style={{ width: `${zoom * 100}%` }}
      >
        {/* Over the names as they're scrolled up under it; the ruler's own first cell can't be, as
            the playhead goes over the ruler and under the names. */}
        {split && (
          <span className="sticky top-0 left-0 z-[calc(var(--names)+1)] -mb-5.5 h-5.5 w-(--track-w) shrink-0 border-(--seam)! border-r border-b bg-(--raised)" />
        )}
        <div className={cn(ROW, split ? "sticky top-0 z-15 h-5.5 shrink-0 bg-(--well)" : "-mb-2")}>
          <span className={cn(LABEL, split && "border-(--seam)! border-r border-b")}>
            {!split && (
              // The button is under its icon and the time, so its name isn't a new one each tenth.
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
            )}
          </span>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the arrows step the player from the keyboard. */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
          <div
            data-ruler
            className={cn(
              "relative cursor-pointer touch-pan-y select-none overflow-hidden text-(length:--text-label) text-muted-foreground tabular-nums",
              split && "border-(--seam)! border-b",
            )}
            onClick={seekTo}
            // Dragged along, it takes the playhead with it, past its own edges too.
            onPointerDown={(e) => e.button === 0 && e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seekTo(e)}
          >
            {times.map((t) => (
              <span
                key={t}
                className={cn(
                  "absolute top-1/2 flex h-4 -translate-y-1/2 items-center pl-1.5",
                  // The names' edge is the line at 0:00.
                  (t > 0 || !split) && "border-l",
                )}
                style={{ left: `${(t / tl.length) * 100}%` }}
              >
                {fine ? tenths(t) : clock(t)}
              </span>
            ))}
            {!split && (
              <span data-end className="absolute inset-y-0 right-1.5 flex items-center">
                {clock(tl.length)}
              </span>
            )}
          </div>
        </div>
        {props.children}
        {/* As wide as the clips and a little more at the start, where all of its head shows. At the
            end the head is cut in half there, or it would make the row scroll. */}
        <div
          className="pointer-events-none absolute inset-y-0 right-0 left-[calc(var(--track-w)-8px)] z-20 overflow-x-clip pl-2"
          aria-hidden
        >
          <div className="relative h-full">
            <span
              data-playhead
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-destructive in-[.dock]:bg-(--error-from)"
              style={{ left: `${Math.min(100, Math.max(0, (time / tl.length) * 100))}%` }}
            >
              {/* Its head stays on the ruler. */}
              <span className="sticky top-0 -ml-1 block h-2 w-2.5 rounded-t-xs rounded-b-full bg-destructive in-[.dock]:bg-(--error-from)" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
  if (!split) return rows;
  return (
    <>
      <Tools tl={tl} time={time} onPlay={props.onPlay} zoom={zoom} onZoom={zoomTo} split={split} />
      {/* Cut in as far down as it goes, tracks or not. The shadow goes over them and stays put as they
          scroll; the names are raised. */}
      <div className="relative isolate min-h-0 flex-1 before:absolute before:inset-y-0 before:right-0 before:left-(--track-w) before:-z-1 before:bg-(--well) after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:left-(--track-w) after:z-40 after:shadow-(--cut)">
        {rows}
        {more !== undefined && (
          <span
            aria-hidden
            data-more
            className="pointer-events-none absolute inset-x-0 z-40 h-4 shadow-(--under)"
            style={{ bottom: more }}
          />
        )}
      </div>
      <div className="max-h-1/3 shrink-0 overflow-y-auto">{props.under}</div>
    </>
  );
}
