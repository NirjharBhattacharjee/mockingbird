import { GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import { CircleAlert, LoaderCircle, Palette, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/lib/editor";
import { gradeOp, same, sourceAt, stillAt, WHEELS } from "@/lib/grade";
import { usePreview, useViewer, viewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Clips, Compare } from "../colour/bar";
import { Curves } from "../colour/curves";
import { Easy } from "../colour/easy";
import { Scopes } from "../colour/scope";
import { Wheel } from "../colour/wheel";
import { Button } from "../ui/button";

const VIEWS = ["basic", "wheels", "curves"] as const;
type View = (typeof VIEWS)[number];
const VIEW_NAMES: Record<View, string> = { basic: "Basic", wheels: "Wheels", curves: "Curves" };
/** What each view's reset puts back. The input stays: it's what the footage is, not a choice of look. */
const GROUPS: Record<View, (keyof Grade)[]> = {
  basic: ["exposure", "contrast", "temperature", "tint", "saturation", "look", "lookMix"],
  wheels: WHEELS.flatMap((w) => (["R", "G", "B", "M"] as const).map((c) => `${w}${c}` as const)),
  curves: ["curve", "curveR", "curveG", "curveB"],
};

function Empty(props: { children: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <Palette className="size-5 text-muted-foreground" aria-hidden />
      <h3 className="text-(length:--text-title) font-semibold">Colour</h3>
      <p className="max-w-sm text-(length:--text-panel) text-muted-foreground">{props.children}</p>
    </div>
  );
}

/**
 * The Colour tab: the grade of the clip under the playhead. Every move shows
 * the engine's graded still in the player; letting go saves it as one
 * version through the `grade` op, the same grade the agent writes.
 */
export function ColourTab() {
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
  return <Grading />;
}

function Grading() {
  const e = useEditor();
  if (!e?.tl || !e.video.looks) throw new Error("unreachable");
  const { tl, hand, thread } = e;
  const looks = e.video.looks;
  const clip =
    tl.clips.find((c) => e.time >= c.start && e.time < c.start + c.length) ?? tl.clips[0];
  if (!clip) throw new Error("unreachable");
  const saved = clip.grade ?? GRADE_DEFAULTS;
  // The grade being set, and the clip it's of: on the render that picks another clip, that
  // clip's saved grade shows, so the first still asked for never carries the last clip's grade.
  const [mine, setMine] = useState({ id: clip.id, g: saved });
  const g = mine.id === clip.id ? mine.g : saved;
  const now = useRef(g);
  const [view, setView] = useState<View>("basic");
  const working = thread.running || thread.waiting;
  const off = working;

  // What the server saved (or the agent set) shows as soon as it comes, and on a no. When
  // the agent starts, a change still being made is dropped, as it can't be saved.
  const savedKey = `${clip.id}|${JSON.stringify(saved)}|${hand.error ?? ""}|${off}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `savedKey` stands for the clip, its grade, a no and `off`.
  useEffect(() => {
    now.current = saved;
    setMine({ id: clip.id, g: saved });
  }, [savedKey]);

  const live = (p: Partial<Grade>) => {
    if (off) return;
    now.current = { ...now.current, ...p };
    setMine({ id: clip.id, g: now.current });
  };
  const commit = () => {
    if (off || same(now.current, saved)) return;
    hand.edit(tl.name, [gradeOp(clip.id, now.current)]);
  };
  const reset = (keys: (keyof Grade)[]) => {
    live(Object.fromEntries(keys.map((k) => [k, GRADE_DEFAULTS[k]])) as Partial<Grade>);
    commit();
  };
  const everyClip = () => {
    if (off) return;
    hand.edit(
      tl.name,
      tl.clips.map((c) => gradeOp(c.id, now.current)),
    );
  };

  // The frame under the playhead while paused; while it plays, the moment it was paused at.
  const { playing } = useViewer();
  const held = useRef(e.time);
  if (!playing) held.current = e.time;
  const at = Math.round(held.current * 10) / 10;
  const still = clip.still && stillAt(clip.still, sourceAt(clip, held.current));
  // Nothing is asked for while it plays: each clip it crosses would be a request.
  const preview = usePreview(playing ? undefined : still, g, clip.id);
  const [compare, setCompare] = useState(false);
  const graded = !same(g, GRADE_DEFAULTS);
  useEffect(() => {
    viewer.set({ graded: preview.src, before: still, compare, at, plain: !graded });
  }, [preview.src, still, compare, at, graded]);
  useEffect(() => () => viewer.clear(), []);
  const showing = compare ? still : preview.src;

  const status = working
    ? "The agent is working. You can grade once it's done."
    : hand.busy
      ? "Saving…"
      : undefined;

  return (
    <div className="flex min-h-full gap-(--pad)">
      <h3 className="sr-only">Colour of {clip.label}</h3>
      <Clips clips={tl.clips} picked={clip.id} onPick={(c) => e.seek(c.start)} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Colour controls"
            className="flex rounded-md bg-muted p-0.5"
          >
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                onKeyDown={(ev) => {
                  const by = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
                  if (!by) return;
                  const next = VIEWS[(VIEWS.indexOf(v) + by + VIEWS.length) % VIEWS.length] as View;
                  setView(next);
                  (
                    ev.currentTarget.parentElement?.querySelector(
                      `[data-view="${next}"]`,
                    ) as HTMLElement | null
                  )?.focus();
                }}
                data-view={v}
                tabIndex={view === v ? 0 : -1}
                className={cn(
                  "h-6 rounded-sm px-2.5 text-(length:--text-secondary) font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-(--dur-2) ease-(--ease-out) focus-visible:ring-2 focus-visible:ring-ring",
                  view === v && "bg-background text-foreground shadow-sm",
                )}
              >
                {VIEW_NAMES[v]}
              </button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-muted-foreground"
            disabled={off}
            onClick={() => reset(GROUPS[view])}
          >
            <RotateCcw /> Reset {VIEW_NAMES[view].toLowerCase()}
          </Button>
          <span className="ml-auto flex items-center gap-1.5">
            {status && (
              <span
                role="status"
                className="flex items-center gap-1.5 text-(length:--text-secondary) text-muted-foreground"
              >
                {hand.busy && !working && (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                )}
                {status}
              </span>
            )}
            <Compare on={compare} set={setCompare} disabled={!preview.src} />
            {tl.clips.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                disabled={off}
                onClick={everyClip}
              >
                Apply to every clip
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-muted-foreground"
              disabled={off || (!graded && !clip.grade)}
              onClick={() => {
                live(GRADE_DEFAULTS);
                if (clip.grade) hand.edit(tl.name, [{ op: "grade", id: clip.id, grade: null }]);
              }}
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
            {hand.error ??
              (!clip.still || preview.missing
                ? "This clip has no picture to show a grade on, so there is nothing to see here."
                : `The graded picture didn't come, so the last one is showing. ${preview.error}`)}
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-wrap items-start gap-(--pad)">
          <div
            role="tabpanel"
            aria-label={VIEW_NAMES[view]}
            className="flex min-w-0 flex-1 flex-wrap gap-3"
            // New for each clip too: a number half typed for one clip is never saved to the next.
            key={`${view}|${clip.id}`}
          >
            {view === "basic" && (
              <Easy
                g={g}
                looks={looks}
                still={clip.still}
                onLive={live}
                onCommit={commit}
                disabled={off}
              />
            )}
            {view === "wheels" &&
              WHEELS.map((w) => (
                <Wheel key={w} name={w} g={g} onLive={live} onCommit={commit} disabled={off} />
              ))}
            {view === "curves" && <Curves g={g} onLive={live} onCommit={commit} disabled={off} />}
          </div>
          <Scopes src={showing} />
        </div>
      </div>
    </div>
  );
}
