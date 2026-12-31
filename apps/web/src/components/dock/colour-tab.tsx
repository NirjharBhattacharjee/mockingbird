import { type Bar, GRADE_DEFAULTS, type Grade, goneSaid, type Timeline } from "@mockingbird/wire";
import { CircleAlert, Columns2, Palette, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { storedView, storeView } from "@/lib/colour-view";
import { type Editor, useEditor } from "@/lib/editor";
import { same, sourceAt, stillAt } from "@/lib/grade";
import { useGrading } from "@/lib/grade-draft";
import { spanOf } from "@/lib/hand";
import { useTimelineKeys } from "@/lib/keys";
import { dropped } from "@/lib/library";
import { onBar } from "@/lib/on-bar";
import { useColour, usePlaying, usePreview, useReplaced, viewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { AWAY } from "@/lib/video";
import { AgentChanges, useAgentReview, useHeld } from "../colour/agent-changes";
import { Clips, Compare, More } from "../colour/bar";
import { Curves } from "../colour/curves";
import { Easy } from "../colour/easy";
import { Finish } from "../colour/finish";
import { Match } from "../colour/match";
import { ColourNotesDialog } from "../colour/notes";
import { SaveGrade } from "../colour/save";
import { Scopes } from "../colour/scope";
import { GROUPS, pageOf, VIEW_NAMES, type View, ViewTabs } from "../colour/views";
import { Wipe } from "../colour/wipe";
import { WheelsPage } from "../colour/zones";
import { Button } from "../ui/button";
import { EditorTrouble } from "../video/panel";
import { Row } from "../video/row";
import { Strip } from "../video/strip";

function Empty(props: { children: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <Palette className="size-5 text-muted-foreground" aria-hidden />
      <h3 className="text-(length:--text-title) font-semibold">Colour</h3>
      <p className="max-w-sm text-(length:--text-panel) text-muted-foreground">{props.children}</p>
    </div>
  );
}

/** What the dock gives its grading pages, which the side panel's Colour tab has of its own. */
export type InDock = {
  /** Where Save grade and the page's own buttons go: the dock's one row. */
  slot: HTMLElement | null;
  /** Where the agent's question about an unsaved grade goes: a strip under that row. */
  asks: HTMLElement | null;
  /** Plays or pauses the video; missing with none. */
  onPlay?: () => void;
  /** A clip was clicked. */
  onClip: () => void;
};

/**
 * The grading pages: the grade of the clip under the playhead. Every move
 * shows the engine's graded still in the player and is held unsaved
 * (`lib/grade-draft.ts`) until Save grade sends it as one version through
 * the `grade` op, the same grade the agent writes. `e` and `s` are the
 * video open and its grades, `view` the page.
 */
export function GradingPages(props: {
  e: Editor | undefined;
  s: ReturnType<typeof useGrading>;
  view: View;
  setView: (v: View) => void;
  dock?: InDock;
  /** The Video tab isn't on screen, so the side panel's tab shows the graded still itself. */
  picture?: boolean;
}) {
  const { e, s } = props;
  const page = (what: ReactNode) => (
    <div
      id={props.dock && "dock-page"}
      role="tabpanel"
      aria-label={VIEW_NAMES[props.view]}
      className={cn("min-h-0 flex-1", props.dock && "raised overflow-y-auto")}
    >
      {what}
    </div>
  );
  const empty = (why: string) => page(<Empty>{why}</Empty>);
  if (!e) return empty("Grade each clip here once the video has loaded.");
  // Not a video still to be made: its files are gone, or can't be read.
  if (!e.video.timelines.length && (e.video.missing || e.video.damaged?.length))
    return page(
      <div className={cn("grid gap-2", props.dock && "px-4 py-2")}>
        <EditorTrouble />
      </div>,
    );
  if (!e.video.looks)
    return empty("This copy of mockingbird can't grade yet. Update it to grade here.");
  if (!e.tl || !s.clip)
    return empty(
      "Once the video has clips, grade each one here: exposure, white balance, colour and a look.",
    );
  return <Grading {...props} e={e} tl={e.tl} clip={s.clip} looks={e.video.looks} />;
}

/** The side panel's Colour tab, in a window too narrow for the dock. */
export function ColourTab(props: { picture?: boolean }) {
  const e = useEditor();
  const s = useGrading(e);
  // The tab opens on the page used last; one of the nine pages before #665 opens where it went.
  const [view, pick] = useState<View>(() => pageOf(storedView()));
  const setView = (v: View) => {
    storeView(v);
    pick(v);
  };
  return <GradingPages e={e} s={s} view={view} setView={setView} picture={props.picture} />;
}

function Grading(props: {
  e: Editor;
  s: ReturnType<typeof useGrading>;
  tl: Timeline;
  clip: Bar;
  looks: NonNullable<Editor["video"]["looks"]>;
  view: View;
  setView: (v: View) => void;
  dock?: InDock;
  picture?: boolean;
}) {
  const { e, s, tl, clip, looks, view, setView, dock } = props;
  const { hand, thread } = e;
  const { g, live, off } = s;
  const col = useColour(thread, tl.name, clip.id);
  // A move is saved by Save grade, not when it's let go.
  const commit = () => {};
  const [resets, setResets] = useState(0);
  const back = (to: Partial<Grade>) => {
    live(to);
    setResets((n) => n + 1);
  };
  const reset = (keys: (keyof Grade)[]) =>
    back(Object.fromEntries(keys.map((k) => [k, GRADE_DEFAULTS[k]])) as Partial<Grade>);
  const match = async (strength: number) => {
    const m = await col.run(strength);
    if (!m) return;
    // The whole grade it found, in the player now and in the controls, unsaved like any move.
    live({ ...GRADE_DEFAULTS, ...m.grade });
    if (dock) return;
    setWiping(true);
    setAgainst("reference");
  };

  // The frame under the playhead while paused; while it plays, the moment it was paused at.
  const playing = usePlaying();
  const held = useRef(e.time);
  if (!playing) held.current = e.time;
  // The looks' pictures are of the clip it was paused on: one crossed since has names alone (#956).
  const pausedOn = useRef(clip.id);
  if (!playing) pausedOn.current = clip.id;
  const still = clip.still && stillAt(clip.still, sourceAt(clip, held.current));
  const lutGone = !!g.lut && !!tl.lutsGone?.includes(g.lut);
  // Nothing is asked for while it plays: each clip it crosses would be a request.
  const preview = usePreview(
    playing ? undefined : still,
    held.current,
    g,
    clip.id,
    e.video,
    e.state.reload,
    lutGone,
    useReplaced(g.lut, tl.luts),
  );
  const review = useAgentReview(e, s, tl, clip, still, held.current);
  const { held: compare, holdShot, holdAgent } = useHeld();
  const [wiping, setWiping] = useState(false);
  const [notes, setNotes] = useState(false);
  const [against, setAgainst] = useState<"shot" | "reference">("shot");
  const reference = col.references.find((r) => r.path === col.picked);
  const graded = !same(g, GRADE_DEFAULTS);
  // The picture with its own moment, not the playhead's: the next one is still being made.
  const { src, shot, at: shotAt } = preview;
  useEffect(() => {
    viewer.set({ graded: src, before: shot, compare, at: shotAt, plain: !graded, grade: g });
  }, [src, shot, shotAt, compare, graded, g]);
  const { src: agentSrc, at: agentAt } = review.picture ?? {};
  useEffect(() => {
    viewer.set({ agent: agentSrc ? { src: agentSrc, at: agentAt ?? 0 } : undefined });
  }, [agentSrc, agentAt]);
  useEffect(() => () => viewer.clear(), []);
  const old = compare === "agent" ? agentSrc : undefined;
  const showing = compare === "shot" ? still : (old ?? preview.src);
  const agentLine = review.shows && (
    <AgentChanges
      r={review}
      clips={tl.clips}
      clip={clip}
      held={compare === "agent"}
      hold={holdAgent}
      onHold={() => e.player.current?.pause()}
      onGo={(c) => {
        dock?.onClip();
        e.seek(onBar(c, c.start));
      }}
      className={dock && "raised px-3 @6xl/colour:px-4"}
    />
  );

  // A file dropped anywhere on the tab is a reference to match to.
  const [over, setOver] = useState(false);
  const files = (ev: React.DragEvent) => ev.dataTransfer.types.includes("Files");

  const wipe = wiping && (
    <div className="grid gap-1">
      <div role="toolbar" aria-label="Wipe against" className="flex gap-0.5">
        {(["shot", "reference"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={against === k}
            disabled={k === "reference" && !reference}
            onClick={() => setAgainst(k)}
            className={cn(
              "h-5 rounded-sm px-1.5 text-(length:--text-label) font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              against === k && "bg-accent text-foreground",
            )}
          >
            {k === "shot" ? "As shot" : "Reference"}
          </button>
        ))}
      </div>
      <Wipe
        before={against === "reference" && reference ? reference.still : still || undefined}
        after={preview.src}
        beforeLabel={against === "reference" && reference ? "Reference" : "As shot"}
        afterLabel="Graded"
      />
    </div>
  );

  const wrong = hand.error || preview.error || !clip.still;
  const said = (
    <>
      {clip.masked && (
        <p className="flex items-center gap-1.5 text-(length:--text-secondary) text-muted-foreground">
          <CircleAlert className="size-3.5 shrink-0" aria-hidden />
          This grade covers only part of the picture.{" "}
          {clip.masked === "paused"
            ? "While it plays, the preview shows it on all of it."
            : "The preview shows it on all of it."}
        </p>
      )}
      {wrong && (
        <p
          role="alert"
          className="flex items-center gap-1.5 text-(length:--text-secondary) text-muted-foreground"
        >
          <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
          <span className="min-w-0 wrap-anywhere">
            {hand.error ??
              (clip.missing || preview.gone
                ? e.video.away
                  ? AWAY
                  : `${clip.missing ? goneSaid([clip.missing]) : preview.error} Put it back where it was to grade this clip.`
                : !clip.still || preview.missing
                  ? "This clip has no picture to show a grade on, so there is nothing to see here."
                  : `The graded picture didn't come${src ? ", so the last one is showing" : ""}. ${preview.error}`)}
          </span>
        </p>
      )}
    </>
  );
  const page = (
    <div
      id={dock && "dock-page"}
      role="tabpanel"
      aria-label={VIEW_NAMES[view]}
      // In the dock it's raised over the scope beside it.
      className={cn(
        "@container flex min-w-0",
        dock && "relative z-10 bg-(--raised) shadow-(--cast)",
      )}
      // New for each clip too, and each video, whose first clips share an id: a number half typed
      // for one clip is never saved to the next.
      key={`${view}|${tl.name}|${clip.id}`}
    >
      {view === "basic" && (
        <Easy
          g={g}
          looks={looks}
          luts={col.luts}
          still={clip.id === pausedOn.current ? clip.still : undefined}
          resets={resets}
          onLive={live}
          onCommit={commit}
          disabled={off}
        />
      )}
      {view === "wheels" && <WheelsPage g={g} onLive={live} onCommit={commit} disabled={off} />}
      {view === "curves" && <Curves g={g} onLive={live} onCommit={commit} disabled={off} />}
      {view === "finish" && <Finish g={g} onLive={live} onCommit={commit} disabled={off} />}
      {view === "match" && <Match c={col} onMatch={match} disabled={off} />}
    </div>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the Match view has the same thing as a button.
    <div
      data-colour
      className={cn(
        "@container/colour",
        dock ? "parts flex min-h-0 flex-1 flex-col" : "min-h-full rounded-md",
        over &&
          (dock
            ? // Over its parts, which would hide an outline of its own.
              "relative after:pointer-events-none after:absolute after:inset-0 after:z-50 after:border-2 after:border-primary after:border-dashed"
            : "outline-2 outline-primary outline-dashed"),
      )}
      onDragOver={(ev) => {
        if (!files(ev)) return;
        // Always claim a file, or the browser opens it in place of the workspace.
        ev.preventDefault();
        if (!off) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(ev) => {
        setOver(false);
        if (!files(ev)) return;
        ev.preventDefault();
        const file = ev.dataTransfer.files[0];
        if (!file || off) return;
        setView("match");
        void col.drop(file, dropped(ev.dataTransfer).folders);
      }}
    >
      <h3 className="sr-only">Colour of {clip.label}</h3>
      {notes && <ColourNotesDialog onClose={() => setNotes(false)} />}
      {dock ? (
        <>
          <GradingStrip e={e} s={s} tl={tl} clip={clip} dock={dock} agent={review.ids} />
          {agentLine}
          <div className="parts flex min-h-0 flex-1 flex-col overflow-y-auto">
            {(clip.masked || wrong) && (
              <div className="raised grid gap-2 px-3 py-2 @6xl/colour:px-4">{said}</div>
            )}
            {/* The page, and the scope right of it or under it. They fill the height that's left. */}
            <div className="parts grid flex-1 grid-cols-1 @4xl/colour:grid-cols-[minmax(0,1fr)_18rem]">
              {page}
              <Scopes src={showing} />
            </div>
          </div>
          {dock.slot &&
            createPortal(
              <SaveGrade e={e} s={s} dock={{ asks: dock.asks }}>
                <Compare on={compare === "shot"} set={holdShot} disabled={!preview.src} dock />
                <More
                  onPage={view === "match" ? undefined : () => reset(GROUPS[view])}
                  onAll={graded ? () => back(GRADE_DEFAULTS) : undefined}
                  onEvery={tl.clips.length > 1 ? s.everyClip : undefined}
                  onNotes={() => setNotes(true)}
                  disabled={off}
                />
              </SaveGrade>,
              dock.slot,
            )}
        </>
      ) : (
        // One column: the picture, the bar, the clips, the page, the scopes, Save grade.
        <div className="flex flex-col gap-(--pad)">
          {props.picture &&
            (showing ? (
              <img
                data-colour-picture
                src={showing}
                alt={`${clip.label}, ${old ? "before the agent" : compare === "shot" ? "as shot" : "graded"}`}
                className="aspect-video w-full rounded-md bg-(--viewer) object-contain ring-1 ring-border"
              />
            ) : (
              <div data-colour-picture className="aspect-video w-full rounded-md bg-(--viewer)" />
            ))}
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ViewTabs view={view} set={setView} g={g} />
              {/* One row that wraps as a whole, so a narrow panel spends one line on it. */}
              <span className="ml-auto flex flex-wrap items-center gap-1.5">
                {view !== "match" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    disabled={off}
                    onClick={() => reset(GROUPS[view])}
                  >
                    <RotateCcw /> Reset
                    <span className="sr-only"> {VIEW_NAMES[view].toLowerCase()}</span>
                  </Button>
                )}
                <Button
                  variant={wiping ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={wiping}
                  onClick={() => setWiping(!wiping)}
                >
                  <Columns2 /> Wipe
                </Button>
                <Compare on={compare === "shot"} set={holdShot} disabled={!preview.src} />
                {tl.clips.length > 1 && (
                  <Button variant="outline" size="sm" disabled={off} onClick={s.everyClip}>
                    <span aria-hidden>Apply to all</span>
                    <span className="sr-only">Apply to every clip</span>
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={off || !graded}
                  onClick={() => back(GRADE_DEFAULTS)}
                >
                  Reset all
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setNotes(true)}
                >
                  Colour notes
                </Button>
              </span>
            </div>
            {said}
          </div>
          <Clips
            clips={tl.clips}
            picked={clip.id}
            unsaved={s.unsavedIds}
            agent={review.ids}
            onPick={(c) => e.seek(onBar(c, c.start))}
          />
          {agentLine}
          {page}
          {wipe || <Scopes src={showing} />}
          {/* On the side panel's bottom edge: stuck at minus the scroller's padding, so nothing
              scrolls by under it. */}
          <div className="sticky -bottom-(--pad) -mx-(--pad) -mb-(--pad) flex flex-wrap items-center justify-end gap-2 border-t bg-background px-(--pad) py-2">
            <SaveGrade e={e} s={s} />
          </div>
        </div>
      )}
    </div>
  );
}

const NOTHING = () => {};

/**
 * The timeline's clips over a grading page, in the place they have there:
 * the one being graded outlined, a full dot on each graded one, a hollow
 * one on each with a grade not saved yet and a plus on each the agent changed. They can't be moved or cut here.
 */
function GradingStrip(props: {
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
      className="well relative isolate shrink-0 px-3 py-0.5 shadow-none after:pointer-events-none after:absolute after:inset-0 after:z-40 after:shadow-(--cut) @6xl/colour:px-4"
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
