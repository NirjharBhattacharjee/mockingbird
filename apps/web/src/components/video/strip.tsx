import type { Changed, ThreadVideo, VersionInfo } from "@mockingbird/wire";
import { History, ImageOff } from "lucide-react";
import { useState } from "react";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { ago, echoes } from "@/lib/video";
import { Button } from "../ui/button";
import { Badge } from "./badge";
import { Wipe } from "./compare";

/** As tall as the dock leaves room for, under its tabs and the strip. */
const PICTURE =
  "h-[max(8rem,calc(var(--dock-h,320px)-10rem))] max-w-full shrink-0 rounded-md bg-(--viewer)";
export const BUSY = "You can go back or keep a version once the agent has finished.";
/** A change's pictures were drawn from footage changed since its version (#635). */
export const Stale = (props: { change?: Changed }) =>
  props.change?.footageChanged ? (
    <p className="text-xs text-muted-foreground">
      Footage changed since this version: the picture shows it as it is now.
    </p>
  ) : null;
const both = (c: Changed): c is Changed & { before: string; after: string } =>
  !!(c.before && c.after);
/** A frame of the composed video is made on the spot (#608): only the picked version asks for one. */
const still = (src?: string) => (src?.includes("/frame?") ? undefined : src);
const thumb = (v: VersionInfo) =>
  v.changes.map((c) => still(c.after)).find(Boolean) ??
  v.changes.map((c) => still(c.before)).find(Boolean);

/**
 * The versions as a strip of pictures, newest first. The picked one shows
 * its before and after with a wipe, and its words beside it.
 */
export function Strip(props: {
  video: ThreadVideo;
  busy: boolean;
  onBack: (v: VersionInfo) => void;
}) {
  const { video, busy } = props;
  const [id, setId] = useState<string>();
  const now = useNow();
  // The picked change belongs to the version it was picked in: a newer one has changes of its own.
  const [picked, setPicked] = useState<{ of: string; n: number }>();
  // Pictures that couldn't be made, such as one of a video whose look isn't approved: words only.
  const [failed, setFailed] = useState<string[]>([]);
  const pair = (c: Changed) => both(c) && !failed.includes(c.before) && !failed.includes(c.after);
  const v = video.versions.find((x) => x.id === id) ?? video.versions[0];
  if (!v) return null;
  const which = picked?.of === v.id ? picked.n : undefined;
  const first = v.changes.findIndex(pair);
  const shown = v.changes[which ?? Math.max(first, 0)];
  const one = shown && (shown.after ?? shown.before);
  const alone = shown && !pair(shown) && one && !failed.includes(one) ? one : undefined;

  return (
    <div className="grid gap-3">
      <ul aria-label="Versions" className="flex gap-2 overflow-x-auto p-1">
        {video.versions.map((x) => {
          const src = thumb(x);
          return (
            <li key={x.id} className="shrink-0">
              <button
                type="button"
                aria-pressed={x.id === v.id}
                data-version={x.id}
                className={cn(
                  "grid w-24 gap-0.5 rounded-md p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  x.id === v.id && "ring-2 ring-primary",
                )}
                onClick={() => {
                  setId(x.id);
                  setPicked(undefined);
                }}
              >
                <span className="grid aspect-video place-items-center overflow-hidden rounded bg-(--viewer) text-muted-foreground">
                  {src ? (
                    <img src={src} alt="" className="size-full object-cover" />
                  ) : (
                    <ImageOff className="size-4" aria-hidden />
                  )}
                </span>
                <span className="truncate text-xs font-medium">{x.title}</span>
                <span className="truncate text-(length:--text-label) text-muted-foreground tabular-nums">
                  {ago(x.at, now)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-start gap-4">
        {shown &&
          (pair(shown) ? (
            <Wipe
              key={`${v.id}/${which ?? first}`}
              before={shown.before as string}
              after={shown.after as string}
              text={shown.text}
              className={PICTURE}
              onError={(src) => setFailed((f) => [...f, src])}
            />
          ) : (
            alone && (
              <img
                src={alone}
                alt={shown.text}
                className={cn(PICTURE, "object-contain")}
                onError={() => setFailed((f) => [...f, alone])}
              />
            )
          ))}
        <div className="grid min-w-48 flex-1 content-start gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{v.title}</h3>
            {v === video.versions[0] && <Badge>Latest</Badge>}
            {v.id === video.inVideo && <Badge>In the video</Badge>}
          </div>
          <Stale change={shown} />
          {!echoes(v) && (
            <ul className="grid gap-1">
              {v.changes.map((c, n) => (
                // Changes have no id of their own, and their order never changes within a version.
                // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                <li key={n}>
                  {pair(c) ? (
                    <button
                      type="button"
                      aria-pressed={c === shown}
                      className={cn(
                        "w-full rounded px-2 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                        c === shown && "bg-accent",
                      )}
                      onClick={() => setPicked({ of: v.id, n })}
                    >
                      {c.text}
                    </button>
                  ) : (
                    <p className="px-2 py-1 text-sm text-muted-foreground">{c.text}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(video.versions[0] !== v || video.unsaved) && (
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={busy}
              title={busy ? BUSY : undefined}
              onClick={() => props.onBack(v)}
            >
              <History /> Go back to this
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
