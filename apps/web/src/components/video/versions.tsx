import type { Changed, Thread, ThreadVideo, VersionInfo } from "@mockingbird/wire";
import { CircleCheck, History } from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { ago, echoes, UNSAVED } from "@/lib/video";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Badge } from "./badge";
import { Compare } from "./compare";
import { BUSY, Stale, Strip } from "./strip";

const SHOWN = 3;

/** What a thread whose folder is gone says in place of its versions and its timeline (#568). */
export const MISSING =
  "This thread's files can't be found. They may have been moved or deleted outside mockingbird.";

/**
 * What each version changed, newest first, with a way back to any of them.
 * It doesn't read the editor, so the player's time passing doesn't draw it again.
 */
export const Versions = memo(function Versions(props: {
  thread: Thread;
  video: ThreadVideo;
  reload: () => void;
  /** Lists the next older versions too (#568). */
  older?: () => void;
  /** A strip of the versions' pictures with the picked one's before and after, in place of the list. */
  strip?: boolean;
}) {
  const { thread, video } = props;
  const w = useWorkspace();
  const [asking, setAsking] = useState<Asking>();
  const [comparing, setComparing] = useState<Changed>();
  const now = useNow();
  const busy = thread.running;
  const { replaces } = video;

  const confirm = async () => {
    const a = asking;
    setAsking(undefined);
    if (!a) return;
    await w.run(() =>
      a.kind === "back" ? w.t.back(thread.id, { version: a.version.id }) : w.t.keep(thread.id),
    );
    props.reload();
  };

  return (
    <div className="grid gap-3">
      <h2 className={cn("text-sm font-semibold", props.strip && "sr-only")}>What changed</h2>
      {video.canKeep && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-secondary/60 px-3 py-2.5 text-sm">
          <p className="min-w-0 flex-1">
            {video.replaces
              ? "The video's current version is newer than this thread's start. Keeping this one replaces it."
              : "This thread's edit isn't the video's current one yet."}
          </p>
          <Button size="sm" disabled={busy} onClick={() => setAsking({ kind: "keep" })}>
            Keep this version
          </Button>
        </div>
      )}
      {/* The pictures, under the keep banner: below them, a short dock would cut the banner off. */}
      {props.strip && (
        <Strip
          video={video}
          busy={busy}
          onBack={(version) => setAsking({ kind: "back", version })}
        />
      )}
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
      {video.versions.length === 0 && (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
          {video.missing ? MISSING : "No versions yet. Each edit the agent saves shows up here."}
        </p>
      )}
      {!props.strip && (
        <ol className="grid gap-3">
          {video.versions.map((v, n) => (
            <Card
              key={v.id}
              version={v}
              latest={n === 0}
              inVideo={v.id === video.inVideo}
              now={now}
              onCompare={setComparing}
            >
              {/* The newest too, when there are changes since: going back to it saves them first. */}
              {(n > 0 || video.unsaved) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  title={busy ? BUSY : undefined}
                  onClick={() => setAsking({ kind: "back", version: v })}
                >
                  <History /> Go back to this
                </Button>
              )}
            </Card>
          ))}
        </ol>
      )}
      {video.count !== undefined && props.older && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <p>
            The newest {video.versions.length} of {video.count} versions.
          </p>
          <Button variant="outline" size="sm" onClick={props.older}>
            <History /> Show older
          </Button>
        </div>
      )}
      <Compare change={comparing} onClose={() => setComparing(undefined)} />
      <Ask
        asking={asking}
        replaces={replaces}
        onClose={() => setAsking(undefined)}
        onConfirm={confirm}
      />
    </div>
  );
});

export type Asking = { kind: "back"; version: VersionInfo } | { kind: "keep" };

/** Asks before keeping the thread's edit in the video, or going back to a version. */
export function Ask(props: {
  asking?: Asking;
  replaces: ThreadVideo["replaces"];
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { asking, replaces } = props;
  const now = useNow();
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
                ? `The video's current version, "${replaces.title}", saved ${ago(replaces.at, now)}, is newer than this thread's start. This thread's edit takes its place. That version stays in the video's versions.`
                : "This thread's edit becomes the video's current one. The one it replaces stays in its versions."}
          </DialogDescription>
        </div>
        {asking?.kind === "keep" && replaces && replaces.changes.length > 0 && (
          <section aria-label="What keeping changes" className="grid gap-2">
            <h3 className="text-sm font-medium">What changes in the video</h3>
            <ul className="grid max-h-[50vh] gap-3 overflow-y-auto">
              {replaces.changes.map((c, n) => (
                // As in a version: no ids, and the order never changes.
                // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                <li key={n} className="grid gap-1.5">
                  <Pictures change={c} />
                  <p className="text-sm">{c.text}</p>
                  <Stale change={c} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button onClick={props.onConfirm}>
            {asking?.kind === "keep" ? "Keep it" : "Go back"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Card(props: {
  version: VersionInfo;
  latest: boolean;
  inVideo: boolean;
  /** The list's one clock, so the rows don't each keep a timer. */
  now: number;
  onCompare: (c: Changed) => void;
  children?: ReactNode;
}) {
  const { version: v } = props;
  const [all, setAll] = useState(false);
  const changes = all ? v.changes : v.changes.slice(0, SHOWN);
  return (
    <li className="grid gap-3 rounded-lg border bg-card p-3 text-card-foreground">
      <div className="flex min-w-0 items-baseline gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{v.title}</h3>
        {/* The thread's own newest, and the one the video is: not always the same (#441). */}
        {props.latest && <Badge>Latest</Badge>}
        {props.inVideo && <Badge>In the video</Badge>}
        <span className="shrink-0 text-xs text-muted-foreground">{ago(v.at, props.now)}</span>
      </div>
      <ul className="grid gap-3">
        {changes.map((c, n) => (
          // Changes have no id of their own, and their order never changes within a version.
          // biome-ignore lint/suspicious/noArrayIndexKey: as above.
          <li key={n} className="grid gap-1.5">
            <Pictures change={c} onCompare={() => props.onCompare(c)} />
            {!echoes(v) && <p className="text-sm">{c.text}</p>}
            <Stale change={c} />
          </li>
        ))}
      </ul>
      {(v.changes.length > SHOWN || props.children) && (
        <div className="flex flex-wrap items-center gap-2">
          {v.changes.length > SHOWN && (
            <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${v.changes.length} changes`}
            </Button>
          )}
          <span className="ml-auto">{props.children}</span>
        </div>
      )}
    </li>
  );
}

/**
 * A change's stills, before the words. A pair opens the larger comparison, where there is one.
 * Each is asked for when it scrolls into view; one that can't be made, such as a frame of the
 * video whose look isn't approved yet (#608), leaves the words alone.
 */
function Pictures(props: { change: Changed; onCompare?: () => void }) {
  const { before, after, text } = props.change;
  const [failed, setFailed] = useState(false);
  const pics = [
    before && { src: before, name: "Before" },
    after && { src: after, name: "After" },
  ].filter((p) => !!p);
  if (pics.length === 0 || failed) return null;
  const row = (
    <span className="grid grid-cols-2 gap-2">
      {pics.map((p) => (
        <span key={p.name} className="grid gap-1">
          <img
            src={p.src}
            alt={`${p.name}: ${text}`}
            loading="lazy"
            onError={() => setFailed(true)}
            className="aspect-video w-full rounded-md bg-viewer object-contain"
          />
          <span className="text-xs text-muted-foreground">{p.name}</span>
        </span>
      ))}
    </span>
  );
  if (pics.length < 2 || !props.onCompare) return row;
  return (
    <button
      type="button"
      aria-label={`Compare before and after: ${text}`}
      className="rounded-md text-left outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      onClick={props.onCompare}
    >
      {row}
    </button>
  );
}
