import type { Changed, VersionInfo } from "@mockingbird/wire";
import { ChevronRight, History, Minus, Pencil, Plus } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AGAIN_MS, ago, echoes, markOf, shapeOf } from "@/lib/video";
import { Button } from "../ui/button";
import { Badge } from "./badge";
import { Tag, Wipe } from "./compare";

/**
 * The Review tab's rows (#666): pictures first, then the words. A row of What
 * changed is one change; a row of History is a version, or its neighbours of
 * the same name folded into one. Each opens to its larger pictures.
 */

type Kind = NonNullable<Changed["kind"]>;

export const pictured = (c?: Changed) => !!(c?.before || c?.after);

/** As wide as 16rem tall makes it, but a vertical video's still wide enough to see. */
const WIDE = "w-[min(100%,max(14rem,calc(16rem*var(--shape))))]";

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
  added: { sign: "+", said: "Added", tone: "var(--success)", icon: Plus },
  removed: { sign: "−", said: "Removed", tone: "var(--destructive)", icon: Minus },
  changed: { sign: "~", said: "Changed", tone: "var(--warning)", icon: Pencil },
};

function Mark(props: { kind: Kind }) {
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

/**
 * The small picture at a row's start: before beside after, or the one there is. With none to
 * show, an icon of the kind of change.
 */
function Pair(props: { change?: Changed; kind: Kind }) {
  const [failed, setFailed] = useState<string[]>([]);
  const shown = [quick(props.change?.before), quick(props.change?.after)].filter(
    (s): s is string => !!s && !failed.includes(s),
  );
  const Icon = MARKS[props.kind].icon;
  return (
    <span aria-hidden className="flex h-10 w-18.5 shrink-0 gap-0.5 overflow-hidden rounded-md">
      {shown.map((s, n) => (
        <img
          // biome-ignore lint/suspicious/noArrayIndexKey: before then after, which can be one address.
          key={n}
          src={s}
          alt=""
          loading="lazy"
          className="h-full min-w-0 flex-1 bg-(--viewer) object-cover"
          onError={() => setFailed((f) => [...f, s])}
        />
      ))}
      {shown.length === 0 && (
        <span data-tile className="grid flex-1 place-items-center bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </span>
      )}
    </span>
  );
}

/** A change's large pictures: a wipe between the two, or the one there is, then its words. */
export function Large(props: { change: Changed; words?: boolean }) {
  const { before, after, text } = props.change;
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string[]>([]);
  // The one picture's shape, when there's only one: the wipe finds its own.
  const [shape, setShape] = useState(shapeOf(0, 0));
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
          className={WIDE}
          onError={fail}
          onLoad={load}
          names={names}
        />
      ) : (
        one && (
          <figure
            className={cn("relative m-0 overflow-hidden rounded-md bg-(--viewer)", WIDE)}
            style={{ aspectRatio: shape, "--shape": shape } as CSSProperties}
          >
            <img
              src={one}
              alt={text}
              loading="lazy"
              onLoad={(e) => {
                setShape(shapeOf(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight));
                load(one);
              }}
              onError={() => fail(one)}
              className="size-full object-contain"
            />
            <figcaption>
              <Tag className={one === ok(after) ? "right-2" : "left-2"}>
                {one === ok(after) ? names.after : names.before}
              </Tag>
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

/**
 * A row's line: the open arrow, the mark, the picture, then the words, and what sits at its end.
 * With no `onToggle` there's nothing to open, so it's no button.
 */
function Line(props: {
  open: boolean;
  onToggle?: () => void;
  kind: Kind;
  change?: Changed;
  children: ReactNode;
  end?: ReactNode;
}) {
  const row = "flex min-w-0 flex-1 basis-72 items-center gap-3 rounded-md px-1 py-2 text-left";
  const inside = (
    <>
      {props.onToggle ? (
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2)",
            props.open && "rotate-90",
          )}
        />
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}
      <Mark kind={props.kind} />
      <Pair change={props.change} kind={props.kind} />
      <span className="min-w-0 flex-1 text-sm break-words">{props.children}</span>
    </>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {props.onToggle ? (
        <button
          type="button"
          aria-expanded={props.open}
          onClick={props.onToggle}
          className={cn(
            row,
            "outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          {inside}
        </button>
      ) : (
        <div className={row}>{inside}</div>
      )}
      {props.end}
    </div>
  );
}

/** One change between the video now and the thread's edit. */
export function ChangeRow(props: { change: Changed; open: boolean; onToggle: () => void }) {
  const c = props.change;
  const opens = pictured(c);
  return (
    <li className="border-b py-1 last:border-b-0">
      <Line
        open={props.open}
        onToggle={opens ? props.onToggle : undefined}
        kind={c.kind ?? "changed"}
        change={c}
      >
        {c.text}
      </Line>
      {opens && props.open && (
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
  const first =
    v.changes.find((c) => quick(c.after) || quick(c.before)) ??
    v.changes.find(pictured) ??
    v.changes[0];
  // Earlier saves, a picture, or words the row doesn't already say.
  const opens = rest.length > 0 || v.changes.some(pictured) || !echoes(v);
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
        onToggle={opens ? () => setOpen(!open) : undefined}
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
      {opens && open && (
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
