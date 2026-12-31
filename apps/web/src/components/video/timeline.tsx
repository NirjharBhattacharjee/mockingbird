import type { Bar, HandOp, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { ChevronDown, CircleAlert, Clapperboard, Images } from "lucide-react";
import { type FocusEvent, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { spanOf } from "@/lib/hand";
import { useTimelineKeys } from "@/lib/keys";
import { CAPTIONS, hasWords } from "@/lib/pick";
import { lanes } from "@/lib/tracks";
import { cn } from "@/lib/utils";
import { damagedSaid } from "@/lib/video";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { CaptionWords } from "./caption-words";
import { Inspector, type Kind } from "./inspector";
import { Missing } from "./missing";
import type { Hand } from "./picture";
import { Row } from "./row";
import { Shortcuts } from "./shortcuts";
import { Strip } from "./strip";
import { Split } from "./tools";
import { TrimHandles } from "./trim-handles";
import { Voice } from "./voice";

const WORKING =
  "The agent is working on the video. You can change it by hand once it has finished.";

type Laid = { kind: Kind; name: string; track: [badge: string, name: string]; bars: Bar[] };

/** The rows of what's laid over the picture, the top one first, and of the sounds: those with anything on them. */
function laid(tl: Timeline): { over: Laid[]; sounds: Laid[] } {
  const over: Laid[] = [
    { kind: "text", name: "Text", track: ["V3", "Titles"], bars: tl.texts },
    { kind: "overlay", name: "Overlays", track: ["V2", "Overlays"], bars: tl.inserts },
  ];
  const sounds = lanes(tl.sound).map(
    (bars, i): Laid => ({
      kind: "sound",
      name: i ? `Sound ${i + 1}` : "Sound",
      track: [`A${i + 2}`, "Music"],
      bars,
    }),
  );
  const filled = (r: Laid) => r.bars.length > 0;
  return { over: over.filter(filled), sounds: sounds.filter(filled) };
}

/**
 * Which of a project's videos the timeline is of, when it has several. In
 * the dock's row (`dock`) an icon stands for the name where there's no room.
 */
export function WhichVideo(props: {
  video: ThreadVideo;
  tl?: Timeline;
  hand: Hand;
  dock?: boolean;
}) {
  const { video, tl, hand } = props;
  if (video.timelines.length < 2 || !tl) return null;
  return (
    <Select value={tl.name} onValueChange={(name) => hand.pick(name)}>
      <SelectTrigger
        aria-label="Which video"
        title={tl.name}
        className={cn(
          "max-w-40",
          props.dock &&
            "h-7 rounded-(--corner) hover:bg-foreground/8 hover:text-foreground pointer-coarse:h-9 @max-2xl/dock:px-1.5 @max-2xl/dock:[&>svg:last-child]:hidden",
        )}
      >
        {props.dock && (
          <Clapperboard className="hidden size-4 shrink-0 @max-2xl/dock:block" aria-hidden />
        )}
        <span className={cn("truncate", props.dock && "@max-2xl/dock:sr-only")}>
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {video.timelines.map((x) => (
          <SelectItem key={x.name} value={x.name}>
            {x.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** What's wrong with the video's files: one that can't be read, or footage that can't be found. */
export function Trouble(props: { video: ThreadVideo; tl?: Timeline }) {
  const { video, tl } = props;
  return (
    <>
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
    </>
  );
}

/**
 * A video's timeline. In the dock it's an editor's tracks: what's laid over the
 * picture on top, the clips, their voice, the sounds and the captions, with a bar
 * over them. In a narrow window's side panel it's the clips, and the rest on request. With the rows open, a bar can be selected and changed by hand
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
  /** The player, which the arrows pause. */
  player?: RefObject<HTMLVideoElement | null>;
  /** Plays or pauses it, for Space and the ruler's button; missing with nothing to play. */
  onPlay?: () => void;
  /** In the dock: it scrolls by itself, with what's selected in a line along its bottom. */
  dock?: boolean;
  /** The player isn't on screen, so what's wrong with the files is said here. */
  trouble?: boolean;
}) {
  const { thread, video, hand } = props;
  const w = useWorkspace();
  // With every clip gone, the rows are drawn as long as what's left on them reaches (#423).
  // The same one as the player moves, so no bar is drawn again for that.
  const tl = useMemo(() => props.tl && { ...props.tl, length: spanOf(props.tl) }, [props.tl]);
  const { dock } = props;
  const { picked, off } = hand;
  // The dock has the room for every row, always.
  const open = dock || hand.open;
  const root = useRef<HTMLDivElement>(null);
  /** The control a change was made from, so the keyboard's focus can go back to it. */
  const from = useRef<string>(undefined);
  /** The control focus last left, which a change made on the way out came from. */
  const left = useRef<string>(undefined);
  const working = thread.running || thread.waiting;
  const empty = !tl || !(tl.length > 0);
  const [notice, say] = useState<string>();
  const lost = useState<Record<string, string | undefined>>({});
  const barsOf = (kind: Kind | typeof CAPTIONS) =>
    !tl || kind === CAPTIONS
      ? []
      : { clip: tl.clips, text: tl.texts, overlay: tl.inserts, sound: tl.sound }[kind];
  const bar = open && picked ? barsOf(picked.kind).find((b) => b.id === picked.id) : undefined;

  // A notice is about the key just pressed, and goes after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => say(undefined), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  const row = { onSeek: props.onSeek };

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
      onPlay: props.onPlay ?? (() => {}),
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
  // change is in, focus goes back to it, or to what's selected, or to the rows' button,
  // or the first clip.
  useEffect(() => {
    if (hand.busy || !from.current) return;
    const at = document.activeElement;
    const el = root.current;
    if (el && (!at || at === document.body || at.matches(":disabled"))) {
      const to =
        el.querySelector<HTMLElement>(`[data-hand="${from.current}"]:not(:disabled)`) ??
        el.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        el.querySelector<HTMLElement>("[data-rows]") ??
        el.querySelector<HTMLElement>('[data-row="Clips"] [data-bar]') ??
        el.querySelector<HTMLElement>("[data-bar]");
      to?.focus();
    }
    from.current = undefined;
  }, [hand.busy]);

  const lines = (tl: Timeline) => {
    const { over, sounds } = laid(tl);
    const above = over.map((r) => line(tl, r));
    const clipped = picked?.kind === "clip" ? bar?.id : undefined;
    const main = (
      <Row
        key="Clips"
        name="Clips"
        kind="clip"
        track={dock ? ["V1", "Main"] : undefined}
        tl={tl}
        bars={tl.clips}
        {...row}
        picked={clipped}
        // Selecting a clip opens the rows, where its controls are (#407).
        onPick={(id) => pick("clip", id)}
        // Dragged along the row, a clip moves to a new place in the cut (#407).
        onMove={off ? undefined : edit}
      >
        {clipped && bar && (
          <TrimHandles bar={bar} clip length={tl.length} disabled={off} onTrim={edit} />
        )}
      </Row>
    );
    return (
      <>
        {dock && above}
        {main}
        {open && (
          <>
            {tl.clips.length > 0 && (
              <Voice
                tl={tl}
                badge={dock ? "A1" : undefined}
                {...row}
                picked={clipped}
                onPick={(id) => pick("clip", id)}
              />
            )}
            {!dock && above}
            {sounds.map((r) => line(tl, r))}
            {/* A row with nothing on it isn't drawn: in the side panel, one line says how to fill them. */}
            {!dock && over.length + sounds.length === 0 && (
              <p className="text-xs text-muted-foreground">Add text, an overlay or sound.</p>
            )}
            <Row
              name="Captions"
              kind="captions"
              track={dock ? ["C1", "Captions"] : undefined}
              tl={tl}
              bars={
                tl.captions || tl.captionsByPage
                  ? [{ id: CAPTIONS, start: 0, length: tl.length, label: "Captions on" }]
                  : []
              }
              {...row}
              shows="On"
              empty="Off"
              picked={picked?.kind === CAPTIONS ? CAPTIONS : undefined}
              onPick={captions ? (id) => pick(CAPTIONS, id) : undefined}
            />
          </>
        )}
      </>
    );
  };
  const line = (tl: Timeline, r: Laid) => (
    <Row
      key={r.name}
      name={r.name}
      kind={r.kind}
      track={dock ? r.track : undefined}
      tl={tl}
      bars={r.bars}
      {...row}
      picked={picked?.kind === r.kind ? bar?.id : undefined}
      onPick={(id) => pick(r.kind, id)}
    >
      {/* A text's and an overlay's ends set when they show (#407). */}
      {r.kind !== "sound" && picked?.kind === r.kind && bar && (
        <TrimHandles bar={bar} clip={false} length={tl.length} disabled={off} onTrim={edit} />
      )}
    </Row>
  );

  // By the player when that's on screen: in one place, so it isn't read out twice.
  const trouble = (props.trouble || video.timelines.length === 0) && (
    <div className="grid gap-2 px-4 py-2 empty:hidden">
      <Trouble video={video} tl={tl} />
    </div>
  );
  const strip =
    empty || !tl ? (
      // A damaged video isn't empty: what's wrong with it is said.
      !(video.damaged?.length && video.timelines.length === 0) && (
        <div className="grid justify-items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground in-[.dock]:mx-4 in-[.dock]:my-2">
          <p>Nothing is on the timeline yet. Ask the agent, or add footage yourself.</p>
          <Button variant="outline" size="sm" onClick={() => w.library(thread.project)}>
            <Images /> Add from Files
          </Button>
        </div>
      )
    ) : (
      <Strip
        key={tl.name}
        thread={thread.id}
        tl={tl}
        time={props.time}
        player={props.player}
        onSeek={props.onSeek}
        onPlay={props.onPlay}
        dock={dock}
        split={
          dock && (
            <Split
              tl={tl}
              time={props.time}
              locked={working ? WORKING : undefined}
              saving={off}
              onOps={edit}
            />
          )
        }
        under={trouble}
      >
        {lines(tl)}
      </Strip>
    );

  const said = !empty && (
    <p
      role="status"
      className={cn("text-(length:--text-label) text-muted-foreground", !notice && "sr-only")}
    >
      {notice}
    </p>
  );
  const selected = open && !empty && tl && (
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
          splits={!dock}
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
        !working &&
        !dock && (
          <p className="text-xs text-muted-foreground">
            Select something on the timeline to change it.
          </p>
        )
      )}
    </>
  );
  // Before the field's own blur, which is where it commits.
  const onBlurCapture = (e: FocusEvent) => {
    left.current = (e.target as HTMLElement).dataset.hand;
  };

  if (dock) {
    return (
      <div ref={root} className="flex min-h-0 flex-1 flex-col" onBlurCapture={onBlurCapture}>
        {empty ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {strip}
            {trouble}
          </div>
        ) : (
          strip
        )}
        {/* Shut with nothing selected and nothing to say. A notice is still read out as it comes. */}
        {!empty && (
          <div
            data-line
            className={cn(
              "flex max-h-3/5 shrink-0 flex-col justify-center",
              (notice || hand.error || working || bar || (picked?.kind === CAPTIONS && captions)) &&
                "min-h-13 border-(--seam)! border-t px-4 py-2",
            )}
          >
            <div className="grid min-h-0 gap-1.5 overflow-y-auto">
              {said}
              {selected}
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div ref={root} className="grid gap-2" onBlurCapture={onBlurCapture}>
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="text-sm font-semibold">Timeline</h2>
        <WhichVideo video={video} tl={tl} hand={hand} />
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
      <Trouble video={video} tl={tl} />
      {strip}
      {said}
      {selected}
    </div>
  );
}
