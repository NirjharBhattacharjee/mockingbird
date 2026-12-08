import type { Bar, HandOp, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { ChevronDown, CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { useChange } from "@/lib/use-change";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Inspector, type Kind } from "./inspector";
import { Row, Ruler } from "./row";
import { TrimHandles } from "./trim-handles";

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
 * page moves until the server has said yes.
 */
export function TimelineView(props: {
  thread: Thread;
  video: ThreadVideo;
  /** The video whose timeline shows. */
  tl?: Timeline;
  onName: (name: string) => void;
  time: number;
  onSeek: (seconds: number) => void;
  reload: () => void;
}) {
  const { thread, video, tl } = props;
  const w = useWorkspace();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<{ kind: Kind; id: string }>();
  const change = useChange(video, props.reload);
  const root = useRef<HTMLDivElement>(null);
  /** The control a change was made from, so the keyboard's focus can go back to it. */
  const from = useRef<string>(undefined);
  /** The control focus last left, which a change made on the way out came from. */
  const left = useRef<string>(undefined);
  const working = thread.running || thread.waiting;
  const off = working || change.busy;
  const empty = !tl || !(tl.length > 0) || tl.clips.length === 0;
  const barsOf = (kind: Kind) =>
    !tl ? [] : kind === "clip" ? tl.clips : (ROWS.find((r) => r.kind === kind)?.of(tl) ?? []);
  const bar = open && picked ? barsOf(picked.kind).find((b) => b.id === picked.id) : undefined;

  const row = { time: props.time, onSeek: props.onSeek };

  const edit = (ops: HandOp[]) => {
    if (!tl || off || ops.length === 0) return;
    // A field that commits as focus leaves it isn't the active element any more.
    from.current = (document.activeElement as HTMLElement | null)?.dataset.hand ?? left.current;
    change.run(() => w.t.edit(thread.id, { video: tl.name, ops }));
  };

  // A control that's disabled while its change is made loses the keyboard's focus. Once the
  // change is in, focus goes back to it, or to what's selected, or to the rows' button.
  useEffect(() => {
    if (change.busy || !from.current) return;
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
  }, [change.busy]);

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
          <Select
            value={tl.name}
            onValueChange={(name) => {
              setPicked(undefined);
              props.onName(name);
            }}
          >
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
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-muted-foreground"
            aria-expanded={open}
            data-rows
            onClick={() => setOpen(!open)}
          >
            {open ? "Fewer rows" : "All rows"}
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        )}
      </div>
      {empty || !tl ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
          Nothing is on the timeline yet.
        </p>
      ) : (
        <div className="grid gap-1.5">
          <Row
            name="Clips"
            tl={tl}
            bars={tl.clips}
            {...row}
            tall
            picked={picked?.kind === "clip" ? bar?.id : undefined}
            onPick={open ? (id) => setPicked({ kind: "clip", id }) : undefined}
          >
            {picked?.kind === "clip" && bar && (
              <TrimHandles clip={bar} length={tl.length} disabled={off} onTrim={edit} />
            )}
          </Row>
          {open && (
            <>
              {ROWS.map((r) => (
                <Row
                  key={r.kind}
                  name={r.name}
                  tl={tl}
                  bars={r.of(tl)}
                  {...row}
                  tone={r.tone}
                  picked={picked?.kind === r.kind ? bar?.id : undefined}
                  onPick={(id) => setPicked({ kind: r.kind, id })}
                />
              ))}
              <Row
                name="Captions"
                tl={tl}
                bars={
                  tl.captions
                    ? [{ id: "on", start: 0, length: tl.length, label: "Captions on" }]
                    : []
                }
                {...row}
                tone="bg-muted-foreground/20"
              />
            </>
          )}
          <Ruler length={tl.length} />
        </div>
      )}
      {open && !empty && tl && (
        <>
          {change.error && (
            <p role="alert" className="flex items-start gap-2 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {change.error}
            </p>
          )}
          {working && (
            <p className="text-xs text-muted-foreground">
              The agent is working on the video. You can change it by hand once it has finished.
            </p>
          )}
          {bar && picked ? (
            <Inspector
              kind={picked.kind}
              bar={bar}
              tl={tl}
              time={props.time}
              disabled={off}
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
