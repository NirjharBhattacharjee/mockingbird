import type { Bar, HandOp, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { ChevronDown, CircleAlert, Images } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { spanOf } from "@/lib/hand";
import { useTimelineKeys } from "@/lib/keys";
import { CAPTIONS, hasWords } from "@/lib/pick";
import { cn } from "@/lib/utils";
import { damagedSaid } from "@/lib/video";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { CaptionWords } from "./caption-words";
import { Inspector, type Kind } from "./inspector";
import { Missing } from "./missing";
import type { Hand } from "./picture";
import { Row, Ruler } from "./row";
import { Shortcuts } from "./shortcuts";
import { TrimHandles } from "./trim-handles";

const MAX_ZOOM = 32;
const WORKING =
  "The agent is working on the video. You can change it by hand once it has finished.";

/** The rows under the clips, in the order they're drawn. */
const ROWS: { kind: Kind; name: string; tone: string; of: (tl: Timeline) => Bar[] }[] = [
  { kind: "text", name: "Text", tone: "bg-primary/20", of: (tl) => tl.texts },
  { kind: "overlay", name: "Overlays", tone: "bg-warning/30", of: (tl) => tl.inserts },
  { kind: "sound", name: "Sound", tone: "bg-success/25", of: (tl) => tl.sound },
];

/**
 * A video's timeline: the clips as pictures, and on request the rows laid
 * over them. With the rows open, a bar can be selected and changed by hand
 * (#384): each change is one request and one version, and nothing on the
 * page moves until the server has said yes. The selection and the change
 * are the picture's too (#387), so they come from above.
 */
export function TimelineView(props: {
  thread: Thread;
  video: ThreadVideo;
  /** The video whose timeline shows. */
  tl?: Timeline;
  time: number;
  onSeek: (seconds: number) => void;
  hand: Hand;
  /** The player, for Space to play and pause it. */
  player?: RefObject<HTMLVideoElement | null>;
}) {
  const { thread, video, hand } = props;
  const w = useWorkspace();
  // With every clip gone, the rows are drawn as long as what's left on them reaches (#423).
  const tl = props.tl && { ...props.tl, length: spanOf(props.tl) };
  const { open, picked, off } = hand;
  const root = useRef<HTMLDivElement>(null);
  /** The control a change was made from, so the keyboard's focus can go back to it. */
  const from = useRef<string>(undefined);
  /** The control focus last left, which a change made on the way out came from. */
  const left = useRef<string>(undefined);
  const working = thread.running || thread.waiting;
  const empty = !tl || !(tl.length > 0);
  const [zoom, setZoom] = useState(1);
  const [notice, say] = useState<string>();
  const lost = useState<Record<string, string | undefined>>({});
  const scroller = useRef<HTMLDivElement>(null);
  /** Where a zoom is anchored: the share of the rows under the pointer, and how far in from the left edge it is. */
  const anchor = useRef<{ share: number; inset: number }>(undefined);
  const barsOf = (kind: Kind | typeof CAPTIONS) =>
    !tl ? [] : kind === "clip" ? tl.clips : (ROWS.find((r) => r.kind === kind)?.of(tl) ?? []);
  const rows = tl ? ROWS.filter((r) => r.of(tl).length > 0) : [];
  const bar = open && picked ? barsOf(picked.kind).find((b) => b.id === picked.id) : undefined;

  // Ctrl or Cmd with the wheel zooms about the pointer. It's a native listener because a React
  // one is passive and can't stop the page zooming.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scroller only exists once the timeline isn't empty.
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
  }, [empty]);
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
  const was = useRef(props.time);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it follows the playhead, and reads the rest as it is then.
  useEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector('[data-row="Clips"]');
    const before = was.current;
    was.current = props.time;
    if (!el || !row || !tl || zoom <= 1 || props.player?.current?.paused !== false) return;
    const box = row.getBoundingClientRect();
    const x = (t: number) =>
      box.left - el.getBoundingClientRect().left + el.scrollLeft + (t / tl.length) * box.width;
    const edge = el.scrollLeft + el.clientWidth;
    // A tenth of the view stays behind it, so what just played is still in sight.
    if (x(before) <= edge && x(props.time) > edge)
      el.scrollLeft = x(props.time) - el.clientWidth / 10;
  }, [props.time]);
  // A notice is about the key just pressed, and goes after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => say(undefined), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  const row = { time: props.time, onSeek: props.onSeek };

  const edit = (ops: HandOp[]) => {
    if (!tl || working || ops.length === 0) return;
    // A field that commits as focus leaves it isn't the active element any more.
    from.current = (document.activeElement as HTMLElement | null)?.dataset.hand ?? left.current;
    hand.edit(tl.name, ops);
  };
  const pick = (kind: Kind | typeof CAPTIONS, id: string) => tl && hand.pick(tl.name, { kind, id });
  useTimelineKeys(
    {
      tl,
      time: props.time,
      player: props.player,
      onSeek: props.onSeek,
      working,
      saving: hand.busy,
      onOps: edit,
      say,
      root,
    },
    WORKING,
  );
  // The captions have no bar to select, so their row stands for them once they have words to fix.
  const captions = !!tl && hasWords(tl);

  // A control that's disabled while its change is made loses the keyboard's focus. Once the
  // change is in, focus goes back to it, or to what's selected, or to the rows' button.
  useEffect(() => {
    if (hand.busy || !from.current) return;
    const at = document.activeElement;
    const el = root.current;
    if (el && (!at || at === document.body || at.matches(":disabled"))) {
      const to =
        el.querySelector<HTMLElement>(`[data-hand="${from.current}"]:not(:disabled)`) ??
        el.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        el.querySelector<HTMLElement>("[data-rows]");
      to?.focus();
    }
    from.current = undefined;
  }, [hand.busy]);

  return (
    <div
      ref={root}
      className="grid gap-2"
      // Before the field's own blur, which is where it commits.
      onBlurCapture={(e) => {
        left.current = (e.target as HTMLElement).dataset.hand;
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="text-sm font-semibold">Timeline</h2>
        {video.timelines.length > 1 && tl && (
          <Select value={tl.name} onValueChange={(name) => hand.pick(name)}>
            <SelectTrigger aria-label="Which video" className="max-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {video.timelines.map((x) => (
                <SelectItem key={x.name} value={x.name}>
                  {x.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {!empty && (
          <span className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              aria-expanded={open}
              data-rows
              onClick={() => hand.setOpen(!open)}
            >
              {open ? "Fewer rows" : "All rows"}
              <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
            </Button>
            <Shortcuts />
          </span>
        )}
      </div>
      {video.damaged?.map((name) => (
        <p key={name} role="alert" className="flex items-start gap-2 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {damagedSaid(
            name,
            (video.damaged?.length ?? 0) + video.timelines.length > 1,
            video.newer?.includes(name),
          )}
        </p>
      ))}
      {tl && <Missing tl={tl} away={video.away} />}
      {empty || !tl ? (
        // A damaged video isn't empty: what's wrong with it is said above.
        !(video.damaged?.length && video.timelines.length === 0) && (
          <div className="grid justify-items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
            <p>Nothing is on the timeline yet. Ask the agent, or add footage yourself.</p>
            <Button variant="outline" size="sm" onClick={() => w.library(thread.project)}>
              <Images /> Add from the library
            </Button>
          </div>
        )
      ) : (
        <div ref={scroller} className="overflow-x-auto" data-zoom={zoom.toFixed(2)}>
          <div className="grid gap-1.5" style={{ width: `${zoom * 100}%` }}>
            <Row
              name="Clips"
              tl={tl}
              bars={tl.clips}
              {...row}
              tall
              picked={picked?.kind === "clip" ? bar?.id : undefined}
              // Selecting a clip opens the rows, where its controls are (#407).
              onPick={(id) => pick("clip", id)}
              // Dragged along the row, a clip moves to a new place in the cut (#407).
              onMove={off ? undefined : edit}
            >
              {picked?.kind === "clip" && bar && (
                <TrimHandles bar={bar} clip length={tl.length} disabled={off} onTrim={edit} />
              )}
            </Row>
            {open && (
              <>
                {/* A row with nothing on it isn't drawn: with none of them filled, one line says so. */}
                {rows.map((r) => (
                  <Row
                    key={r.kind}
                    name={r.name}
                    tl={tl}
                    bars={r.of(tl)}
                    {...row}
                    tone={r.tone}
                    picked={picked?.kind === r.kind ? bar?.id : undefined}
                    onPick={(id) => pick(r.kind, id)}
                  >
                    {/* A text's and an overlay's ends set when they show (#407). */}
                    {r.kind !== "sound" && picked?.kind === r.kind && bar && (
                      <TrimHandles
                        bar={bar}
                        clip={false}
                        length={tl.length}
                        disabled={off}
                        onTrim={edit}
                      />
                    )}
                  </Row>
                ))}
                {rows.length === 0 && (
                  <p className="text-xs text-muted-foreground">Add text, an overlay or sound.</p>
                )}
                <Row
                  name="Captions"
                  tl={tl}
                  bars={
                    tl.captions || tl.captionsByPage
                      ? [{ id: CAPTIONS, start: 0, length: tl.length, label: "Captions on" }]
                      : []
                  }
                  {...row}
                  tone="bg-muted-foreground/20"
                  empty="Off"
                  picked={picked?.kind === CAPTIONS ? CAPTIONS : undefined}
                  onPick={captions ? (id) => pick(CAPTIONS, id) : undefined}
                />
              </>
            )}
            <Ruler length={tl.length} />
          </div>
        </div>
      )}
      {!empty && (
        <p role="status" className="text-(length:--text-label) text-muted-foreground">
          {notice}
        </p>
      )}
      {open && !empty && tl && (
        <>
          {hand.error && (
            <p role="alert" className="flex items-start gap-2 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {hand.error}
            </p>
          )}
          {working && <p className="text-xs text-muted-foreground">{WORKING}</p>}
          {bar && picked && picked.kind !== CAPTIONS ? (
            <Inspector
              kind={picked.kind}
              bar={bar}
              tl={tl}
              fonts={video.fonts}
              project={thread.project}
              time={props.time}
              disabled={off}
              locked={working}
              onOps={edit}
              lost={lost}
            />
          ) : picked?.kind === CAPTIONS && captions ? (
            <CaptionWords
              thread={thread}
              video={tl.name}
              clips={tl.clips}
              version={video.versions[0]?.id}
              fixes={tl.fixes}
              movable={!tl.captionsByPage}
              disabled={off}
              locked={working}
              onSeek={props.onSeek}
              onOps={edit}
            />
          ) : (
            !working && (
              <p className="text-xs text-muted-foreground">
                Select something on the timeline to change it.
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}
