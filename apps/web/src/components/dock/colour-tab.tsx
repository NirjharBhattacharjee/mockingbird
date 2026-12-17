import { GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import { CircleAlert, Columns2, LoaderCircle, Palette, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/lib/editor";
import { gradeOp, same, sourceAt, stillAt, WHEELS } from "@/lib/grade";
import { useColour, usePreview, useViewer, viewer } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Clips, Compare } from "../colour/bar";
import { Cdl } from "../colour/cdl";
import { Curves } from "../colour/curves";
import { Easy } from "../colour/easy";
import { Finish } from "../colour/finish";
import { Match } from "../colour/match";
import { Scopes } from "../colour/scope";
import { Secondary } from "../colour/secondary";
import { Tone } from "../colour/tone";
import { GROUPS, VIEW_NAMES, type View, ViewTabs } from "../colour/views";
import { Wheel } from "../colour/wheel";
import { Wipe } from "../colour/wipe";
import { Zones } from "../colour/zones";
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
  // A match that's shown but not kept: nothing saves until Keep, so a slider touched on the
  // way doesn't keep it by the way.
  const [pending, setPending] = useState(false);
  const holding = useRef(false);
  const col = useColour(thread.id, tl.name, clip.id);

  // What the server saved (or the agent set) shows as soon as it comes, and on a no. When
  // the agent starts, a change still being made is dropped, as it can't be saved.
  const savedKey = `${clip.id}|${JSON.stringify(saved)}|${hand.error ?? ""}|${off}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `savedKey` stands for the clip, its grade, a no and `off`.
  useEffect(() => {
    now.current = saved;
    holding.current = false;
    setPending(false);
    setMine({ id: clip.id, g: saved });
  }, [savedKey]);

  const live = (p: Partial<Grade>) => {
    if (off) return;
    now.current = { ...now.current, ...p };
    setMine({ id: clip.id, g: now.current });
  };
  const save = () => {
    if (off || same(now.current, saved)) return;
    hand.edit(tl.name, [gradeOp(clip.id, now.current)]);
  };
  const commit = () => {
    if (!holding.current) save();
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
  const match = async (strength: number) => {
    const m = await col.run(strength);
    if (!m) return;
    // The whole grade it found, in the player now and in the controls; Keep saves it.
    live({ ...GRADE_DEFAULTS, ...m.grade });
    holding.current = true;
    setPending(true);
    setWiping(true);
    setAgainst("reference");
  };
  const keep = () => {
    holding.current = false;
    setPending(false);
    save();
  };
  const discard = () => {
    holding.current = false;
    setPending(false);
    live(saved);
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
  const [wiping, setWiping] = useState(false);
  const [against, setAgainst] = useState<"shot" | "reference">("shot");
  const reference = col.references.find((r) => r.path === col.picked);
  const graded = !same(g, GRADE_DEFAULTS);
  useEffect(() => {
    viewer.set({ graded: preview.src, before: still, compare, at, plain: !graded, grade: g });
  }, [preview.src, still, compare, at, graded, g]);
  useEffect(() => () => viewer.clear(), []);
  const showing = compare ? still : preview.src;

  // A file dropped anywhere on the tab is a reference to match to.
  const [over, setOver] = useState(false);
  const files = (ev: React.DragEvent) => ev.dataTransfer.types.includes("Files");

  const status = working
    ? "The agent is working. You can grade once it's done."
    : hand.busy
      ? "Saving…"
      : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the Match view has the same thing as a button.
    <div
      className={cn(
        "flex min-h-full gap-(--pad) rounded-md",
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
        void col.drop(file);
      }}
    >
      <h3 className="sr-only">Colour of {clip.label}</h3>
      <Clips clips={tl.clips} picked={clip.id} onPick={(c) => e.seek(c.start)} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ViewTabs view={view} set={setView} />
          {view !== "match" && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-muted-foreground"
              disabled={off}
              onClick={() => reset(GROUPS[view])}
            >
              <RotateCcw /> Reset<span className="sr-only"> {VIEW_NAMES[view].toLowerCase()}</span>
            </Button>
          )}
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
            {pending && (
              <>
                <span className="text-(length:--text-secondary) text-muted-foreground">
                  Match not kept yet
                </span>
                <Button size="sm" className="h-7" disabled={off} onClick={keep}>
                  Keep
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7"
                  disabled={off}
                  onClick={discard}
                >
                  Discard
                </Button>
              </>
            )}
            <Button
              variant={wiping ? "secondary" : "ghost"}
              size="sm"
              className="h-7"
              aria-pressed={wiping}
              onClick={() => setWiping(!wiping)}
            >
              <Columns2 /> Wipe
            </Button>
            <Compare on={compare} set={setCompare} disabled={!preview.src} />
            {tl.clips.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                disabled={off || pending}
                onClick={everyClip}
              >
                <span aria-hidden>Apply to all</span>
                <span className="sr-only">Apply to every clip</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-muted-foreground"
              disabled={off || (!graded && !clip.grade)}
              onClick={() => {
                live(GRADE_DEFAULTS);
                holding.current = false;
                setPending(false);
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
                luts={col.luts}
                still={clip.still}
                onLive={live}
                onCommit={commit}
                disabled={off}
              />
            )}
            {view === "tone" && <Tone g={g} onLive={live} onCommit={commit} disabled={off} />}
            {view === "wheels" &&
              WHEELS.map((w) => (
                <Wheel key={w} name={w} g={g} onLive={live} onCommit={commit} disabled={off} />
              ))}
            {view === "zones" && <Zones g={g} onLive={live} onCommit={commit} disabled={off} />}
            {view === "curves" && <Curves g={g} onLive={live} onCommit={commit} disabled={off} />}
            {view === "secondary" && (
              <Secondary g={g} onLive={live} onCommit={commit} disabled={off} />
            )}
            {view === "cdl" && <Cdl g={g} onLive={live} onCommit={commit} disabled={off} />}
            {view === "finish" && <Finish g={g} onLive={live} onCommit={commit} disabled={off} />}
            {view === "match" && <Match c={col} onMatch={match} disabled={off} />}
          </div>
          {wiping ? (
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
                      "h-5 rounded-sm px-1.5 text-(length:--text-label) font-medium uppercase tracking-[0.04em] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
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
          ) : (
            <Scopes src={showing} />
          )}
        </div>
      </div>
    </div>
  );
}
