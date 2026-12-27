import { GRADE_DEFAULTS, type Grade, goneSaid } from "@mockingbird/wire";
import { CircleAlert, Columns2, Palette, RotateCcw } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";
import { clipAt } from "@/lib/clip-at";
import { storedView, storeView } from "@/lib/colour-view";
import { useEditor } from "@/lib/editor";
import { same, sourceAt, stillAt } from "@/lib/grade";
import { useGrading } from "@/lib/grade-draft";
import { dropped } from "@/lib/library";
import { onBar } from "@/lib/on-bar";
import { useColour, usePreview, useReplaced, useViewer, viewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { AWAY } from "@/lib/video";
import { Clips, Compare } from "../colour/bar";
import { Curves } from "../colour/curves";
import { Easy } from "../colour/easy";
import { Finish } from "../colour/finish";
import { Match } from "../colour/match";
import { SaveGrade } from "../colour/save";
import { Scopes } from "../colour/scope";
import { GROUPS, pageOf, VIEW_NAMES, type View, ViewTabs } from "../colour/views";
import { Wipe } from "../colour/wipe";
import { WheelsPage } from "../colour/zones";
import { Actions } from "../shell/actions";
import { Button } from "../ui/button";

function Empty(props: { children: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <Palette className="size-5 text-muted-foreground" aria-hidden />
      <h3 className="text-(length:--text-title) font-semibold">Colour</h3>
      <p className="max-w-sm text-(length:--text-panel) text-muted-foreground">{props.children}</p>
    </div>
  );
}

/** Narrow, a column; wide, three, with the page in the middle (#665). */
const LAYOUT =
  "flex flex-col gap-(--pad) @4xl/colour:grid @4xl/colour:grid-cols-[6rem_minmax(0,1fr)_auto] @4xl/colour:items-start @4xl/colour:gap-y-2";
/** The wide grid's areas: a row only for what's there, so an empty one adds no gap. */
function areas(picture?: boolean, save?: boolean) {
  const rows = [
    ["clips bar bar", "auto"],
    ...(picture ? [["clips page pic", "auto"]] : []),
    ["clips page side", "1fr"],
    ...(save ? [["save save save", "auto"]] : []),
  ];
  return {
    gridTemplateAreas: rows.map(([a]) => `"${a}"`).join(" "),
    gridTemplateRows: rows.map(([, r]) => r).join(" "),
  };
}

/**
 * The Colour tab: the grade of the clip under the playhead. Every move shows
 * the engine's graded still in the player and is held unsaved
 * (`lib/grade-draft.ts`) until Save grade sends it as one version through
 * the `grade` op, the same grade the agent writes. `picture` when the Video
 * tab isn't on screen: the tab then shows the graded still itself.
 */
export function ColourTab(props: { picture?: boolean }) {
  const e = useEditor();
  if (!e) return <Empty>Grade each clip here once the video has loaded.</Empty>;
  if (!e.video.looks) {
    return <Empty>This copy of mockingbird can't grade yet. Update it to grade here.</Empty>;
  }
  if (!e.tl?.clips.length) {
    return (
      <Empty>
        Once the video has clips, grade each one here: exposure, white balance, wheels and a look.
      </Empty>
    );
  }
  return <Grading picture={props.picture} />;
}

function Grading(props: { picture?: boolean }) {
  const e = useEditor();
  if (!e?.tl || !e.video.looks) throw new Error("unreachable");
  const { tl, hand, thread } = e;
  const looks = e.video.looks;
  const clip = clipAt(tl.clips, e.time);
  if (!clip) throw new Error("unreachable");
  const s = useGrading(e, tl, clip);
  const { g, live, off } = s;
  // The tab opens on the page used last; one of the nine pages before #665 opens where it went.
  const [view, pick] = useState<View>(() => pageOf(storedView()));
  // In the dock, Save grade goes in its header row.
  const docked = use(Actions) !== null;
  const setView = (v: View) => {
    storeView(v);
    pick(v);
  };
  const col = useColour(thread, tl.name, clip.id);
  // A move is saved by Save grade, not when it's let go.
  const commit = () => {};
  const reset = (keys: (keyof Grade)[]) =>
    live(Object.fromEntries(keys.map((k) => [k, GRADE_DEFAULTS[k]])) as Partial<Grade>);
  const match = async (strength: number) => {
    const m = await col.run(strength);
    if (!m) return;
    // The whole grade it found, in the player now and in the controls, unsaved like any move.
    live({ ...GRADE_DEFAULTS, ...m.grade });
    setWiping(true);
    setAgainst("reference");
  };

  // The frame under the playhead while paused; while it plays, the moment it was paused at.
  const { playing } = useViewer();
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
  const [compare, setCompare] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [against, setAgainst] = useState<"shot" | "reference">("shot");
  const reference = col.references.find((r) => r.path === col.picked);
  const graded = !same(g, GRADE_DEFAULTS);
  // The picture with its own moment, not the playhead's: the next one is still being made.
  const { src, shot, at: shotAt } = preview;
  useEffect(() => {
    viewer.set({ graded: src, before: shot, compare, at: shotAt, plain: !graded, grade: g });
  }, [src, shot, shotAt, compare, graded, g]);
  useEffect(() => () => viewer.clear(), []);
  const showing = compare ? still : preview.src;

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

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the Match view has the same thing as a button.
    <div
      data-colour
      className={cn(
        "@container/colour min-h-full rounded-md",
        over && "outline-2 outline-primary outline-dashed",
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
      {/* Narrow, one column: the picture, the bar, the clips, the page, the scopes, Save grade.
          Wide, the clips down the left, the page in the middle and the picture and scopes on the right. */}
      <div className={LAYOUT} style={areas(props.picture, !docked)}>
        {props.picture && (
          <div className="[grid-area:pic] @4xl/colour:w-52">
            {showing ? (
              <img
                data-colour-picture
                src={showing}
                alt={`${clip.label}, ${compare ? "as shot" : "graded"}`}
                className="aspect-video w-full rounded-md bg-(--viewer) object-contain ring-1 ring-border"
              />
            ) : (
              <div data-colour-picture className="aspect-video w-full rounded-md bg-(--viewer)" />
            )}
          </div>
        )}
        <div className="grid min-w-0 gap-2 [grid-area:bar]">
          {clip.masked && (
            <p className="flex items-center gap-1.5 text-(length:--text-secondary) text-muted-foreground">
              <CircleAlert className="size-3.5 shrink-0" aria-hidden />
              This grade covers only part of the picture.{" "}
              {clip.masked === "paused"
                ? "While it plays, the preview shows it on all of it."
                : "The preview shows it on all of it."}
            </p>
          )}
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
              <Compare on={compare} set={setCompare} disabled={!preview.src} />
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
                onClick={() => live(GRADE_DEFAULTS)}
              >
                Reset all
              </Button>
            </span>
          </div>
          {(hand.error || preview.error || !clip.still) && (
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
        </div>
        <div className="min-w-0 [grid-area:clips] @4xl/colour:relative @4xl/colour:self-stretch">
          <Clips
            clips={tl.clips}
            picked={clip.id}
            unsaved={s.unsavedIds}
            onPick={(c) => e.seek(onBar(c, c.start))}
          />
        </div>
        <div
          role="tabpanel"
          aria-label={VIEW_NAMES[view]}
          className="@container flex min-w-0 [grid-area:page]"
          // New for each clip too: a number half typed for one clip is never saved to the next.
          key={`${view}|${clip.id}`}
        >
          {view === "basic" && (
            <Easy
              g={g}
              looks={looks}
              luts={col.luts}
              still={clip.id === pausedOn.current ? clip.still : undefined}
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
        <div className="min-w-0 [grid-area:side]">
          {wipe || <Scopes src={showing} one={props.picture} />}
        </div>
        {/* In the dock Save grade sits in its header row; in the side panel, on its bottom edge:
            stuck at minus the scroller's padding, so nothing scrolls by under it. */}
        {docked ? (
          <SaveGrade e={e} s={s} />
        ) : (
          <div className="sticky -bottom-(--pad) -mx-(--pad) -mb-(--pad) flex flex-wrap items-center justify-end gap-2 border-t bg-background px-(--pad) py-2 [grid-area:save]">
            <SaveGrade e={e} s={s} />
          </div>
        )}
      </div>
    </div>
  );
}
