import type { Library, LibraryItem, LibraryKind } from "@mockingbird/wire";
import { Film, ImageIcon, LoaderCircle, Play, Plus } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { GROUPS, length, size } from "@/lib/library";
import { cn } from "@/lib/utils";
import { type ChangeFile, FileActions } from "./library-file";
import { SaveCopy } from "./save-copy";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

/** What's open to be watched or looked at. */
type Viewing = {
  title: string;
  url: string;
  /** Which entry of the library it is, to see whether the library still has it. */
  key: string;
  picture?: boolean;
  broken?: boolean;
};

const minute = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * What a library holds, group by group: footage and pictures as pictures to
 * press, sounds with a player each, fonts drawn in themselves, and the
 * finished videos. A clip or a picture opens over the library.
 */
export function LibraryGroups({
  library,
  dir,
  change,
  add,
  working,
  missing,
}: {
  library: Library;
  /** The project's folder, for the desktop app's "Show in folder". */
  dir: string;
  change: ChangeFile;
  /** Puts footage on the open thread's timeline; there's none without an open thread. */
  add?: (name: string) => Promise<void>;
  /** The open thread's agent is working, so its timeline can't be changed by hand. */
  working?: boolean;
  /** A file wouldn't load: the library should be read again, in case it has gone from the disk. */
  missing: () => void;
}) {
  const [viewing, setViewing] = useState<Viewing>();
  const [adding, setAdding] = useState<string>();
  const broken = () => {
    setViewing((v) => v && { ...v, broken: true });
    missing();
  };
  // A file that failed to load and is no longer in the list is gone, not a kind of file the browser can't show.
  const gone = (v: Viewing) =>
    !library.items.some((i) => `${i.kind}/${i.name}` === v.key) &&
    !library.finished.some((f) => `finished/${f.name}` === v.key);
  const meta = (i: LibraryItem) =>
    [i.seconds && length(i.seconds), size(i.bytes), minute(i.at)].filter(Boolean).join(" · ");
  const menu = (i: LibraryItem, className?: string) => (
    <FileActions item={i} change={change} className={className} />
  );
  const of = (kind: LibraryKind) => library.items.filter((i) => i.kind === kind);
  const [footage, pictures, music, fonts] = [
    of("footage"),
    of("pictures"),
    of("music"),
    of("fonts"),
  ];
  return (
    <>
      <Group {...GROUPS.footage} count={footage.length}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {footage.map((i) => (
            <Tile
              key={i.name}
              name={i.name}
              meta={meta(i)}
              thumb={i.thumb}
              video
              onOpen={() => setViewing({ title: i.name, url: i.url, key: `${i.kind}/${i.name}` })}
              menu={menu(i, TILE_MENU)}
            >
              {add && (
                <Button
                  variant="outline"
                  className="mt-1.5 w-full"
                  aria-label={`Add ${i.name} to the timeline`}
                  disabled={working || adding !== undefined}
                  onClick={async () => {
                    setAdding(i.name);
                    await add(i.name);
                    setAdding(undefined);
                  }}
                >
                  {adding === i.name ? (
                    <>
                      <LoaderCircle className="animate-spin" aria-hidden /> Adding
                    </>
                  ) : (
                    <>
                      <Plus /> Add to the timeline
                    </>
                  )}
                </Button>
              )}
            </Tile>
          ))}
        </ul>
        {/* Always there, so a screen reader hears it change. */}
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {adding && `Adding ${adding} to the timeline. A large recording can take a minute.`}
        </p>
        {add && working && (
          <p className="mt-2 text-xs text-muted-foreground">
            The agent is working on the video. You can add footage once it has finished.
          </p>
        )}
      </Group>
      <Group {...GROUPS.pictures} count={pictures.length}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {pictures.map((i) => (
            <Tile
              key={i.name}
              name={i.name}
              meta={meta(i)}
              thumb={i.thumb}
              onOpen={() =>
                setViewing({ title: i.name, url: i.url, key: `${i.kind}/${i.name}`, picture: true })
              }
              menu={menu(i, TILE_MENU)}
            />
          ))}
        </ul>
      </Group>
      <Group {...GROUPS.music} count={music.length}>
        {/* minmax(0, 1fr): an auto column grows to a long name instead of cutting it. */}
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {music.map((i) => (
            <li
              key={i.name}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 sm:flex-nowrap"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{i.name}</p>
                <p className="text-xs text-muted-foreground">{meta(i)}</p>
              </div>
              {/* On a phone the menu sits beside the name, and the player takes the next line. */}
              {menu(i, "sm:order-last")}
              {/* biome-ignore lint/a11y/useMediaCaption: music and sounds have no words to caption. */}
              <audio
                controls
                preload="none"
                src={i.url}
                aria-label={`Play ${i.name}`}
                className="h-10 w-full sm:w-72"
              />
            </li>
          ))}
        </ul>
      </Group>
      <Group {...GROUPS.fonts} count={fonts.length}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {fonts.map((i, n) => (
            <li key={i.name} className="relative min-w-0 rounded-lg border bg-card py-2 pr-12 pl-3">
              {menu(i, "absolute top-2 right-2")}
              {/* The font itself, drawn from its file. Until it loads, or if it can't, the page's own font shows. */}
              {i.url && (
                <style>{`@font-face{font-family:"library-font-${n}";src:url("${i.url}")}`}</style>
              )}
              <p
                aria-hidden
                className="truncate text-2xl leading-snug"
                style={{
                  fontFamily: `"library-font-${n}", ui-sans-serif, system-ui, sans-serif`,
                }}
              >
                Aa Bb Cc 123
              </p>
              <p className="truncate text-sm font-medium">{i.name}</p>
              <p className="text-xs text-muted-foreground">{meta(i)}</p>
            </li>
          ))}
        </ul>
      </Group>
      <Group
        title="Finished videos"
        count={library.finished.length}
        empty="Full renders of this project's videos show up here."
      >
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {library.finished.map((v) => (
            <Tile
              key={v.name}
              name={v.title}
              meta={`${minute(v.at)} · ${size(v.bytes)}${v.from ? ` · ${v.from}` : ""}`}
              thumb={v.thumb}
              video
              onOpen={() => setViewing({ title: v.title, url: v.url, key: `finished/${v.name}` })}
            >
              <SaveCopy url={v.url} dir={dir} title={v.title} />
            </Tile>
          ))}
        </ul>
      </Group>
      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(undefined)}>
        {viewing && (
          <DialogContent className="max-w-3xl gap-3 p-4" aria-describedby={undefined}>
            <DialogTitle className="truncate pr-8 text-base">{viewing.title}</DialogTitle>
            {viewing.broken ? (
              // Gone from the disk, or a kind the library takes and the browser can't show, such as MKV or HEIC.
              <p role="alert" className="py-8 text-center text-sm text-muted-foreground">
                {gone(viewing)
                  ? "This file is gone. It may have been moved or deleted outside mockingbird."
                  : "This kind of file can't be shown here. It can still be used in a video."}
              </p>
            ) : viewing.picture ? (
              <img
                src={viewing.url}
                alt={viewing.title}
                className="max-h-[70vh] w-full rounded-md object-contain"
                onError={broken}
              />
            ) : (
              // biome-ignore lint/a11y/useMediaCaption: the user's own footage and renders come with no caption file.
              <video
                src={viewing.url || undefined}
                controls
                autoPlay
                playsInline
                aria-label={viewing.title}
                className="max-h-[70vh] w-full rounded-md bg-viewer"
                onError={broken}
              />
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function Group(props: { title: string; count: number; empty: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-group={props.title} className="mt-6 first:mt-0">
      <h3 id={id} className="mb-2 flex items-baseline gap-2 text-sm font-semibold">
        {props.title}
        <span className="text-xs font-normal text-muted-foreground">{props.count}</span>
      </h3>
      {props.count === 0 ? (
        <p className="text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        props.children
      )}
    </section>
  );
}

/** Where a file's menu sits on its picture. */
const TILE_MENU = "absolute top-1.5 right-1.5 bg-background/80";

/**
 * A picture of a file with its name under it. The whole of it is the button
 * that opens the file; `menu` sits over the picture's corner, beside it.
 */
function Tile(props: {
  name: string;
  meta: string;
  thumb?: string;
  video?: boolean;
  onOpen: () => void;
  menu?: ReactNode;
  /** Under the name, such as footage's button that puts it on the timeline. */
  children?: ReactNode;
}) {
  // A sound brought in as footage, or a kind of picture ffmpeg can't read, has no picture.
  const [broken, setBroken] = useState(false);
  const Icon = props.video ? Film : ImageIcon;
  return (
    <li className="relative min-w-0">
      <button
        type="button"
        onClick={props.onOpen}
        className="block w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground">
          {props.thumb && !broken ? (
            <img
              src={props.thumb}
              alt=""
              loading="lazy"
              className={cn("size-full", props.video ? "object-cover" : "object-contain")}
              onError={() => setBroken(true)}
            />
          ) : (
            <Icon className="size-6" aria-hidden />
          )}
          {props.video && (
            <span className="absolute bottom-1.5 left-1.5 flex size-6 items-center justify-center rounded-full bg-viewer/60 text-on-viewer">
              <Play className="size-3 fill-current" aria-hidden />
            </span>
          )}
        </span>
        <span className="mt-1.5 block truncate text-sm font-medium">
          <span className="sr-only">{props.video ? "Play " : "Open "}</span>
          {props.name}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{props.meta}</span>
      </button>
      {props.children}
      {props.menu}
    </li>
  );
}
