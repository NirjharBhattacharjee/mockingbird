import { type Bar, GRADE_DEFAULTS, type Timeline } from "@mockingbird/wire";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AgentChange, useAgentChanges } from "@/lib/agent-grades";
import type { Editor } from "@/lib/editor";
import { changed, same } from "@/lib/grade";
import type { useGrading } from "@/lib/grade-draft";
import { onBar } from "@/lib/on-bar";
import { type Held, usePlaying, usePreview } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { AgentMark } from "./agent-mark";
import { holds } from "./bar";
import { PLAIN } from "./choice";

/** How far the playhead may be from where it was, in seconds, and still count as not moved. */
const PUT = 0.1;

/**
 * What the agent's last turn did to the grades, for a grading page: the clips it changed, whether
 * the line about them shows, and the clip under the playhead as it was before, `picture`, made as
 * soon as the line shows so that holding for it is instant. When a turn ends that began with the
 * page open, and the person has left everything where it was, the player goes to the first of them.
 */
export function useAgentReview(
  e: Editor,
  s: ReturnType<typeof useGrading>,
  tl: Timeline,
  clip: Bar,
  /** The frame under the playhead as shot, and its moment. */
  still: string | undefined,
  at: number,
) {
  const { changes, dismiss, ended } = useAgentChanges(e);
  const playing = usePlaying();
  const { running, waiting } = e.thread;
  const working = running || waiting;
  // Also while it waits on an answer, which a look at what it did may decide. The question about
  // a grade changed under an unsaved one comes first.
  const shows = changes.length > 0 && (waiting || (!running && !s.conflicts.length));
  const here = changes.find((c) => c.clip.id === clip.id);
  const before = (shows && here?.before) || undefined;
  const ungraded = !!before && same(before, GRADE_DEFAULTS);
  const key = useMemo(() => before && JSON.stringify(changed(before)), [before]);
  const made = usePreview(
    // Before it had a grade it was as shot, and that picture is there already.
    before && !ungraded && !playing ? still : undefined,
    at,
    before ?? GRADE_DEFAULTS,
    // A new turn's is another picture: the last one's is never shown for it.
    `${tl.name}|${clip.id}|${key}`,
    e.video,
  );
  const src = ungraded ? still : before && made.src;

  /** Where the playhead was when the turn that's going began; none when the page was opened since. */
  const began = useRef<{ video: string; time: number }>(undefined);
  const was = useRef({ working, ended });
  useEffect(() => {
    const last = was.current;
    was.current = { working, ended };
    if (working && !last.working) began.current = { video: tl.name, time: e.time };
    if (ended === last.ended) return;
    const from = began.current;
    began.current = undefined;
    const first = changes[0];
    if (!from || !first || here || working || playing || s.unsaved.length) return;
    if (from.video !== tl.name || Math.abs(e.time - from.time) > PUT) return;
    e.seek(onBar(first.clip, first.clip.start));
  }, [working, ended, changes, here, playing, s.unsaved.length, tl.name, e]);

  return {
    changes,
    ids: new Set(changes.map((c) => c.clip.id)),
    dismiss,
    shows,
    here,
    picture: src ? { src, at: ungraded ? at : (made.at ?? at) } : undefined,
    error: before && !ungraded ? made.error : undefined,
  };
}

/** What's held in place of the graded picture: the frame as shot, or as it was before the agent. */
export function useHeld() {
  const [held, setHeld] = useState<Held>();
  // Letting go of one doesn't let go of the other, held since.
  const hold = useCallback(
    (what: Held, on: boolean) => setHeld((h) => (on ? what : h === what ? undefined : h)),
    [],
  );
  const holdShot = useCallback((on: boolean) => hold("shot", on), [hold]);
  const holdAgent = useCallback((on: boolean) => hold("agent", on), [hold]);
  return { held, holdShot, holdAgent };
}

const ARROW =
  "size-7 text-muted-foreground aria-disabled:opacity-50 max-md:size-7 pointer-coarse:size-8 in-[.dock]:rounded-(--corner)";

/**
 * The line over a grading page's controls once the agent has changed grades: which clips, a way
 * from each to the next, a button held to see the clip as it was before, and a close button.
 */
export function AgentChanges(props: {
  r: ReturnType<typeof useAgentReview>;
  clips: Bar[];
  clip: Bar;
  held: boolean;
  hold: (on: boolean) => void;
  onGo: (c: Bar) => void;
  /** Stops a video that's playing: it's a still that's held. */
  onHold: () => void;
  className?: string;
}) {
  const { r, clip, held, hold } = props;
  const { changes, here } = r;
  const n = props.clips.indexOf(clip) + 1;
  const [first] = changes;
  const off = !here || !!r.error;
  // Gone, or off, while it's held, a button never hears that it was let go.
  useEffect(() => {
    if (off) hold(false);
  }, [off, hold]);
  // What's held is one clip's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it lets go when the clip changes.
  useEffect(() => () => hold(false), [clip.id, hold]);
  useEffect(() => {
    const away = () => hold(false);
    addEventListener("blur", away);
    return () => {
      removeEventListener("blur", away);
      hold(false);
    };
  }, [hold]);
  // From a clip it didn't change too, and round from the last to the first.
  const next = changes.find((c) => c.n > n) ?? first;
  const back = changes.findLast((c) => c.n < n) ?? changes.at(-1);
  if (!first) return null;
  const arrow = (name: string, Icon: typeof X, to: AgentChange | undefined) => {
    const stay = !to || to === here;
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        className={ARROW}
        aria-label={`${name} clip the agent changed`}
        title={`${name} clip the agent changed`}
        // Not `disabled`, which would take the keyboard off it.
        aria-disabled={stay}
        onClick={() => !stay && props.onGo(to.clip)}
      >
        <Icon />
      </Button>
    );
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields.
    <div
      role="group"
      aria-label="The agent's changes"
      data-agent-changes
      className={cn(
        "@container/agent h-8 shrink-0 text-(length:--text-secondary) text-muted-foreground",
        props.className,
      )}
    >
      <div className="flex h-full items-center gap-1">
        <AgentMark className="mr-1" />
        {/* A narrow panel has no room for it in every font: the plus says whose, and "1 of 2" how many. */}
        <span className="min-w-0 truncate text-foreground @max-[32rem]/agent:sr-only">
          The agent changed {changes.length === 1 ? `clip ${first.n}` : `${changes.length} clips`}
        </span>
        <span className="ml-1 flex shrink-0 items-center">
          {arrow("Previous", ChevronLeft, back)}
          <span aria-live="polite" aria-atomic className="min-w-9 text-center tabular-nums">
            {here ? changes.indexOf(here) + 1 : "–"} of {changes.length}
          </span>
          {arrow("Next", ChevronRight, next)}
        </span>
        <Button
          variant={held ? "secondary" : "outline"}
          size="sm"
          className={cn(
            "ml-1 h-6 px-2 select-none pointer-coarse:h-7",
            PLAIN,
            // Held, it's pressed in.
            "in-[.dock]:aria-pressed:bg-(--well) in-[.dock]:aria-pressed:shadow-(--cut)",
          )}
          aria-pressed={held}
          disabled={off}
          title={
            here && r.error
              ? `The picture from before didn't come. ${r.error}`
              : "Hold to see it before the agent"
          }
          {...holds((on) => {
            if (on) props.onHold();
            hold(on);
          })}
        >
          Before the agent
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          className={ARROW}
          aria-label="Close the agent's changes"
          title="Close: the marks go too"
          onClick={r.dismiss}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
