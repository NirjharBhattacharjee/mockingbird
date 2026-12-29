import type { Thread, ThreadVideo, VersionInfo } from "@mockingbird/wire";
import { CircleCheck, History } from "lucide-react";
import { type KeyboardEvent, memo, useEffect, useId, useMemo, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { AWAY, ago, fold, UNSAVED } from "@/lib/video";
import { useStaying } from "../staying";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { BUSY, ChangeRow, HistoryRow, Large, pictured } from "./review-rows";

/** History lists older versions by itself until it has this many rows, or has them all (#666). */
const ROWS = 10;

/** ...and stops at this many versions: one title saved a thousand times isn't paged to its end (#686). */
const MOST = 300;

/** What a thread whose folder is gone says in place of its versions and its timeline (#568). */
export const MISSING =
  "This thread's files can't be found. They may have been moved or deleted outside mockingbird.";

/** What the keep dialog says of the project's other videos (#987). */
const OTHERS = "Videos this thread didn't change stay as they are.";

/** What Review says of the videos this thread kept once that the project has another edit of now, or none (#1048). */
function leaves({ left = [], gone = [] }: ThreadVideo) {
  const all = (names: string[]) =>
    new Intl.ListFormat("en").format(names.map((name) => name || "the files outside any video"));
  return [
    left.length && `The project has another edit of ${all(left)}, so keeping leaves that as it is.`,
    gone.length && `The project no longer has ${all(gone)}, and keeping doesn't bring that back.`,
    "This thread's own is in its versions.",
  ]
    .filter(Boolean)
    .join(" ");
}

const VIEWS = ["changes", "history"] as const;
type View = (typeof VIEWS)[number];

/**
 * The Review tab (#666): What changed, a row for each thing keeping would change in the video,
 * and History, the versions with neighbours of one name folded, each with a way back. Keep this
 * version sits under both. It doesn't read the editor, so the player's time passing doesn't
 * draw it again.
 */
export const Versions = memo(function Versions(props: {
  thread: Thread;
  video: ThreadVideo;
  reload: () => void;
  /** Lists the next older versions too (#568). */
  older?: () => void;
}) {
  const { thread, video, older } = props;
  const w = useWorkspace();
  const [asking, setAsking] = useState<Asking>();
  const [picked, setPicked] = useState<View>();
  // The rows the user opened or shut, by their words, so new data leaves them as they were.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const id = useId();
  const now = useNow();
  const busy = thread.running;
  const { replaces } = video;
  const against = video.against ?? [];
  const view = picked ?? (against.length > 0 ? "changes" : "history");
  const rows = useMemo(() => fold(video.versions), [video.versions]);
  // Its before and after is seen at once.
  const first = against.findIndex(pictured);
  const arrows = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = VIEWS.indexOf(view);
    const to =
      e.key === "ArrowRight" || e.key === "ArrowLeft"
        ? 1 - at
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? 1
            : undefined;
    const next = to === undefined ? undefined : VIEWS[to];
    if (!next) return;
    e.preventDefault();
    setPicked(next);
    e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-view="${next}"]`)?.focus();
  };
  const more = video.count !== undefined;
  const loaded = video.versions.length;
  // Folded, a page of versions can be a row or two: older ones are listed until it fills. A page
  // that only lengthens the fold leaves the rows as they are, so what's loaded is watched too.
  useEffect(() => {
    if (view === "history" && more && rows.length < ROWS && loaded < MOST) older?.();
  }, [view, more, rows.length, loaded, older]);

  const confirm = async (leave: string[]) => {
    const a = asking;
    setAsking(undefined);
    if (!a) return;
    await w.run(() =>
      a.kind === "back"
        ? w.t.back(thread.id, { version: a.version.id })
        : w.t.keep(thread.id, leave),
    );
    props.reload();
  };

  return (
    // How many versions there are, folded or not, for the page's tests to count.
    // As tall as the tab at least, so the Keep bar is at its foot.
    <div className="flex min-h-full flex-col gap-3" data-versions={video.versions.length}>
      <h2 className="sr-only">Review</h2>
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="What to show" className="flex rounded-lg bg-muted p-0.5">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              id={`${id}-${v}`}
              data-view={v}
              aria-selected={view === v}
              aria-controls={`${id}-panel`}
              tabIndex={view === v ? 0 : -1}
              onKeyDown={arrows}
              onClick={() => setPicked(v)}
              className={cn(
                "rounded-md px-3 py-1 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === v && "bg-background font-medium text-foreground shadow-sm",
              )}
            >
              {v === "changes" ? "What changed" : "History"}
            </button>
          ))}
        </div>
        {!video.away && (
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            {view === "changes"
              ? `${against.length} ${against.length === 1 ? "change" : "changes"}`
              : `${video.count ?? video.versions.length} versions`}
          </span>
        )}
      </div>
      {video.current && (
        // Just kept, it arrives softly, with a tick: the one confirmation a keep gets.
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground transition-[opacity,translate] duration-(--dur-3) ease-(--ease-out) starting:translate-y-0.5 starting:opacity-0"
        >
          <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
          This thread's edit is the video's current one.
        </p>
      )}
      {video.unsaved && video.versions.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {UNSAVED}
        </p>
      )}
      {busy && video.versions.length > 1 && <p className="text-xs text-muted-foreground">{BUSY}</p>}
      {/* A group, not a tabpanel: the side panel's own tabpanel holds it, and is found by that role. */}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls. */}
      <div role="group" id={`${id}-panel`} aria-labelledby={`${id}-${view}`} className="grid gap-3">
        {video.versions.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
            {video.away
              ? AWAY
              : video.missing
                ? MISSING
                : "No versions yet. Each edit the agent saves shows up here."}
          </p>
        ) : view === "changes" ? (
          against.length > 0 ? (
            <ul aria-label="What changed">
              {against.map((c, n) => {
                const key = `${thread.id} ${c.text}`;
                const open = toggled[key] ?? n === first;
                return (
                  <ChangeRow
                    // Changes have no id of their own, and their order never changes for one answer.
                    // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                    key={n}
                    change={c}
                    open={open}
                    onToggle={() => setToggled((t) => ({ ...t, [key]: !open }))}
                  />
                );
              })}
            </ul>
          ) : video.unsaved || video.pending ? (
            // The engine sends no changes while there's unsaved work, which isn't "nothing differs".
            <p className="text-sm text-muted-foreground">
              What changes shows once the agent's work is saved.
            </p>
          ) : (
            !video.current &&
            !video.refused && (
              <p className="text-sm text-muted-foreground">
                {video.canKeep
                  ? "The project hasn't got a file this thread's edit plays. Keeping brings it."
                  : video.against
                    ? "Nothing differs from the video now."
                    : // No `against` at all: keeping isn't possible, so nothing was compared.
                      "This thread has no edit to keep, so there's nothing to compare."}
              </p>
            )
          )
        ) : (
          <ol aria-label="History">
            {rows.map((r, n) => (
              <HistoryRow
                // By the oldest, which a new save of the same name doesn't change: an open fold stays open.
                key={r.at(-1)?.id}
                versions={r}
                latest={n === 0}
                inVideo={video.inVideo}
                now={now}
                busy={busy}
                // The newest too, when there are changes since: going back to it saves them first.
                back={(v) => v !== video.versions[0] || !!video.unsaved}
                onBack={(version) => setAsking({ kind: "back", version })}
              />
            ))}
          </ol>
        )}
        {view === "history" && more && older && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <p>
              The newest {video.versions.length} of {video.count} versions.
            </p>
            <Button variant="outline" size="sm" onClick={older}>
              <History /> Show older
            </Button>
          </div>
        )}
      </div>
      {(video.left || video.gone) && !video.missing && (
        <p role="status" className="text-sm text-muted-foreground">
          {leaves(video)}
        </p>
      )}
      {video.refused && (
        <p role="status" className="rounded-lg border bg-secondary px-3 py-2.5 text-sm">
          {video.refused}
        </p>
      )}
      {video.canKeep && (
        // Under both lists, and in sight however far they scroll.
        <div className="sticky bottom-0 z-30 mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-secondary px-3 py-2.5 text-sm">
          <p className="min-w-0 flex-1">
            {replaces
              ? "The video's current version is newer than this thread's start. Keeping this one replaces it."
              : "This thread's edit isn't the video's current one yet."}
          </p>
          <Button size="sm" disabled={busy} onClick={() => setAsking({ kind: "keep" })}>
            Keep this version
          </Button>
        </div>
      )}
      <Ask
        thread={thread.id}
        asking={asking}
        replaces={replaces}
        takes={video.takes}
        onClose={() => setAsking(undefined)}
        onConfirm={confirm}
      />
    </div>
  );
});

export type Asking = { kind: "back"; version: VersionInfo } | { kind: "keep" };

/** Asks before keeping the thread's edit in the video, or going back to a version. */
export function Ask(props: {
  thread: string;
  asking?: Asking;
  replaces: ThreadVideo["replaces"];
  takes?: ThreadVideo["takes"];
  onClose: () => void;
  /** `leave` names the videos of `takes` the user doesn't want in the project. */
  onConfirm: (leave: string[]) => void;
}) {
  const { asking, replaces } = props;
  const now = useNow();
  const keeps = asking?.kind === "keep";
  const staying = useStaying(keeps ? props.thread : undefined, "keep");
  const takes = keeps ? (props.takes ?? []) : [];
  // Each is picked, but one left out before, unless there's nothing else; `flipped` are those
  // the user turned the other way since it opened.
  const [flipped, setFlipped] = useState<string[]>([]);
  useEffect(() => {
    if (!asking) setFlipped([]);
  }, [asking]);
  const rest = takes.some((v) => !v.out);
  const picked = (v: (typeof takes)[number]) => !(v.out && rest) !== flipped.includes(v.id);
  const out = takes.filter((v) => !picked(v));
  // A change in a video left out isn't one keeping makes; with several videos each names its own.
  const changes = replaces?.changes.filter(
    (c) => !out.some((v) => v.names.some((name) => c.text.startsWith(`In ${name}: `))),
  );
  return (
    <Dialog open={!!asking} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <div className="grid gap-1.5 pr-6">
          <DialogTitle>
            {asking?.kind === "keep" ? "Keep this version?" : "Go back to this version?"}
          </DialogTitle>
          <DialogDescription>
            {asking?.kind !== "keep"
              ? "This thread's copy of the video goes back to how it was then. Nothing is lost: going back is saved as a new version."
              : replaces
                ? `The video's current version, "${replaces.title}", saved ${ago(replaces.at, now)}, is newer than this thread's start. This thread's edit takes its place. That version stays in the video's versions. ${OTHERS}`
                : `This thread's edit becomes the video's current one. The one it replaces stays in its versions. ${OTHERS}`}
          </DialogDescription>
        </div>
        {takes.length > 0 && (
          <fieldset className="grid gap-2 text-sm">
            <legend className="mb-2 font-medium">Videos to keep</legend>
            <ul className="grid max-h-[30vh] gap-1.5 overflow-y-auto rounded-lg border bg-secondary px-3 py-2.5">
              {takes.map((v) => (
                <li key={v.id}>
                  <label className="flex items-baseline gap-2">
                    <input
                      type="checkbox"
                      className="translate-y-0.5 accent-primary"
                      checked={picked(v)}
                      onChange={() =>
                        setFlipped(
                          flipped.includes(v.id)
                            ? flipped.filter((id) => id !== v.id)
                            : [...flipped, v.id],
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 break-words">{v.names.join(", ")}</span>
                    {v.fresh && <span className="shrink-0 text-muted-foreground">New</span>}
                    {v.out && (
                      <span className="shrink-0 text-muted-foreground">Left out before</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground">
              A video you leave out stays in this conversation.
            </p>
          </fieldset>
        )}
        {asking?.kind === "keep" && changes && changes.length > 0 && (
          <section aria-label="What keeping changes" className="grid gap-2">
            <h3 className="text-sm font-medium">What changes in the video</h3>
            <ul className="grid max-h-[50vh] gap-3 overflow-y-auto">
              {changes.map((c, n) => (
                // As in a version: no ids, and the order never changes.
                // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                <li key={n}>
                  <Large change={c} words />
                </li>
              ))}
            </ul>
          </section>
        )}
        {staying.list}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button
            disabled={
              keeps && (!staying.asked || (takes.length > 0 && out.length === takes.length))
            }
            onClick={() => props.onConfirm(out.map((v) => v.id))}
          >
            {asking?.kind === "keep" ? "Keep it" : "Go back"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
