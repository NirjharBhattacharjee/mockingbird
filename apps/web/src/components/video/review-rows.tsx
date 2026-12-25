import type { Changed, VersionInfo } from "@mockingbird/wire";
import { ChevronRight, History } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AGAIN_MS, ago, echoes, markOf } from "@/lib/video";
import { Button } from "../ui/button";
import { Badge } from "./badge";
import { Wipe } from "./compare";

/**
 * The Review tab's rows (#666): pictures first, then the words. A row of What
 * changed is one change; a row of History is a version, or its neighbours of
 * the same name folded into one. Each opens to its larger pictures.
 */

export const BUSY = "You can go back or keep a version once the agent has finished.";

/** A change's pictures were drawn from footage changed since its version (#635). */
export const Stale = (props: { change?: Changed }) =>
  props.change?.footageChanged ? (
    <p className="text-xs text-muted-foreground">
      Footage changed since this version: the picture shows it as it is now.
    </p>
  ) : null;

/** Green plus, red minus, yellow for changed; each mixed toward the text so it reads in every theme. */
const MARKS = {
  added: { sign: "+", said: "Added", tone: "var(--success)" },
  removed: { sign: "−", said: "Removed", tone: "var(--destructive)" },
  changed: { sign: "~", said: "Changed", tone: "var(--warning)" },
};

function Mark(props: { kind: NonNullable<Changed["kind"]> }) {
  const m = MARKS[props.kind];
  return (
    <span
      role="img"
      aria-label={m.said}
      data-kind={props.kind}
      className="grid size-5 shrink-0 place-items-center rounded-md border-[1.5px] border-current text-sm leading-none font-bold"
      style={{ color: `color-mix(in oklab, ${m.tone} 75%, var(--foreground))` }}
    >
      {m.sign}
    </span>
  );
}

/** A frame of the composed video is made on the spot (#608): a closed row doesn't ask for one. */
const quick = (src?: string) => (src?.includes("/frame?") ? undefined : src);

/** The small before and after at a row's start: an empty side where there's no picture. */
function Pair(props: { change?: Changed }) {
  const [failed, setFailed] = useState<string[]>([]);
  const side = (src?: string) => {
    const s = quick(src);
    return (
      <span className="h-10 w-9 overflow-hidden bg-(--viewer)">
        {s && !failed.includes(s) && (
          <img
            src={s}
            alt=""
            loading="lazy"
            className="size-full object-cover"
            onError={() => setFailed((f) => [...f, s])}
          />
        )}
      </span>
    );
  };
  return (
    <span aria-hidden className="flex shrink-0 gap-0.5 overflow-hidden rounded-md">
      {side(props.change?.before)}
      {side(props.change?.after)}
    </span>
  );
}

/** A change's large pictures: a wipe between the two, or the one there is, then its words. */
export function Large(props: { change: Changed; words?: boolean }) {
  const { before, after, text } = props.change;
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string[]>([]);
  const load = (s: string) => setLoaded((l) => (l.includes(s) ? l : [...l, s]));
  const ok = (s?: string) => (s && !failed.includes(s) ? s : undefined);
  // A frame of the video can take seconds to make, or fail (#1196): each side says so.
  const name = (side: string, s?: string) =>
    s && !loaded.includes(s) ? `${side}: being made…` : side;
  const names = { before: name("Before", before), after: name("After", after) };
  const lost = [before && !ok(before) && "before", after && !ok(after) && "after"].filter(Boolean);
  // Asked for once more, since git may only have been slow (#1092).
  const tried = useRef(new Set<string>());
  const fail = (s: string) => {
    setFailed((f) => [...f, s]);
    if (tried.current.has(s)) return;
    tried.current.add(s);
    setTimeout(() => setFailed((f) => f.filter((o) => o !== s)), AGAIN_MS);
  };
  const one = ok(after) ?? ok(before);
  return (
    <div className="grid gap-1.5">
      {ok(before) && ok(after) ? (
        <Wipe
          before={before as string}
          after={after as string}
          text={text}
          className="w-[min(100%,calc(16rem*var(--shape)))]"
          onError={fail}
          onLoad={load}
          names={names}
        />
      ) : (
        one && (
          <figure className="m-0 grid gap-1">
            <img
              src={one}
              alt={text}
              loading="lazy"
              onLoad={() => load(one)}
              onError={() => fail(one)}
              className="max-h-64 w-fit max-w-full rounded-md bg-viewer object-contain"
            />
            <figcaption className="text-xs text-muted-foreground">
              {one === ok(after) ? names.after : names.before}
            </figcaption>
          </figure>
        )
      )}
      {lost.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {before && after
            ? lost.length === 2
              ? "The before and after pictures couldn't be made."
              : `The ${lost[0]} picture couldn't be made.`
            : "The picture couldn't be made."}
        </p>
      )}
      {props.words && <p className="text-sm">{text}</p>}
      <Stale change={props.change} />
    </div>
  );
}

/** A row's line: the open arrow, the mark, the pictures, then the words, and what sits at its end. */
function Line(props: {
  open: boolean;
  onToggle: () => void;
  kind: NonNullable<Changed["kind"]>;
  change?: Changed;
  children: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button
        type="button"
        aria-expanded={props.open}
        onClick={props.onToggle}
        className="flex min-w-0 flex-1 basis-72 items-center gap-3 rounded-md px-1 py-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2)",
            props.open && "rotate-90",
          )}
        />
        <Mark kind={props.kind} />
        <Pair change={props.change} />
        <span className="min-w-0 flex-1 text-sm">{props.children}</span>
      </button>
      {props.end}
    </div>
  );
}

/** One change between the video now and the thread's edit. */
export function ChangeRow(props: { change: Changed }) {
  const [open, setOpen] = useState(false);
  const c = props.change;
  return (
    <li className="border-b py-1 last:border-b-0">
      <Line open={open} onToggle={() => setOpen(!open)} kind={c.kind ?? "changed"} change={c}>
        {c.text}
      </Line>
      {open && (
        <div className="pb-3 pl-8">
          <Large change={c} />
        </div>
      )}
    </li>
  );
}

/** A version, or several neighbours of one name, newest first, each with a way back. */
export function HistoryRow(props: {
  versions: VersionInfo[];
  latest: boolean;
  inVideo?: string;
  now: number;
  busy: boolean;
  /** Whether the newest can be gone back to: not the thread's latest, unless it has unsaved work. */
  back: (v: VersionInfo) => boolean;
  onBack: (v: VersionInfo) => void;
}) {
  const [open, setOpen] = useState(false);
  const [v, ...rest] = props.versions;
  if (!v) return null;
  const all = props.versions;
  const first = v.changes.find((c) => quick(c.after) || quick(c.before)) ?? v.changes[0];
  const go = (x: VersionInfo) =>
    props.back(x) && (
      <Button
        variant="outline"
        size="sm"
        disabled={props.busy}
        title={props.busy ? BUSY : undefined}
        onClick={() => props.onBack(x)}
      >
        <History /> Go back to this
      </Button>
    );
  return (
    <li className="border-b py-1 last:border-b-0" data-saves={all.length}>
      <Line
        open={open}
        onToggle={() => setOpen(!open)}
        kind={markOf(all.flatMap((x) => x.changes))}
        change={first}
        end={go(v)}
      >
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-medium">{v.title}</span>
          {rest.length > 0 && <span className="text-muted-foreground">{all.length} saves</span>}
          {/* The thread's own newest, and the one the video is: not always the same (#441). */}
          {props.latest && <Badge>Latest</Badge>}
          {all.some((x) => x.id === props.inVideo) && <Badge>In the video</Badge>}
          <span className="text-xs text-muted-foreground tabular-nums">{ago(v.at, props.now)}</span>
        </span>
      </Line>
      {open && (
        <div className="grid gap-3 pb-3 pl-8">
          {v.changes.map((c, n) => (
            // Changes have no id of their own, and their order never changes within a version.
            // biome-ignore lint/suspicious/noArrayIndexKey: as above.
            <Large key={n} change={c} words={!echoes(v)} />
          ))}
          {rest.length > 0 && (
            <ul aria-label="Earlier saves" className="grid gap-1">
              {rest.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="text-muted-foreground tabular-nums">{ago(x.at, props.now)}</span>
                  {x.id === props.inVideo && <Badge>In the video</Badge>}
                  <span className="ml-auto">{go(x)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
