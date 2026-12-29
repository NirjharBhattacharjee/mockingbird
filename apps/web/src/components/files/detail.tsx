import { LoaderCircle, Play, Plus } from "lucide-react";
import { useId, useState } from "react";
import { type Entry, length, size, when } from "@/lib/library";
import { cn } from "@/lib/utils";
import { type ChangeFile, FileActions } from "../library-file";
import { SaveCopy } from "../save-copy";
import { Button } from "../ui/button";
import { Thumb } from "./tree";

/** A finger's height on a phone or anything touched. */
const TALL = "max-lg:h-10 pointer-coarse:h-10";

/**
 * The picked file: its picture, player or letters, what's known of it, and
 * what can be done with it. Under the tree, or beside it where there's room.
 */
export function FileDetail(props: {
  file?: Entry;
  /** The file that was picked has left the library. */
  gone: boolean;
  /** The project's folder, for the desktop app's "Show in folder". */
  dir: string;
  change: ChangeFile;
  /** Puts footage on the open thread's timeline; there's none without an open thread. */
  add?: (name: string) => Promise<void>;
  /** The open thread's agent is working, so its timeline can't be changed by hand. */
  working?: boolean;
  open: (file: Entry) => void;
  /** A sound wouldn't load: the library should be read again. */
  missing: () => void;
}) {
  const { file: f, add, working } = props;
  const [adding, setAdding] = useState<string>();
  const about = f && [
    f.seconds && length(f.seconds),
    size(f.bytes),
    f.group === "finished" ? when(f.at) : `added ${when(f.at)}`,
    f.from,
  ];
  return (
    <section
      aria-label="Picked file"
      className={cn(
        "max-h-3/5 shrink-0 overflow-y-auto border-t p-3 @3xl:max-h-none @3xl:w-80 @3xl:border-t-0 @3xl:border-l",
        !f && !props.gone && !adding && "hidden @3xl:block",
      )}
    >
      {f && about ? (
        <div className="flex flex-col gap-3 @min-[460px]:flex-row @3xl:flex-col">
          <Preview key={f.key} file={f} open={() => props.open(f)} missing={props.missing} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium break-words">{f.name}</p>
            <p className="text-xs break-words text-muted-foreground">
              {about.filter(Boolean).join(" · ")}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {add && f.group === "footage" && (
                <Button
                  variant="secondary"
                  className={cn("px-3", TALL)}
                  aria-label={`Add to the timeline: ${f.name}`}
                  disabled={working || adding !== undefined}
                  onClick={async () => {
                    setAdding(f.name);
                    await add(f.name);
                    setAdding(undefined);
                  }}
                >
                  {adding === f.name ? (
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
              {f.item ? (
                <FileActions
                  item={f.item}
                  change={props.change}
                  className="max-lg:size-10 pointer-coarse:size-10"
                />
              ) : (
                <div className="-ml-3 max-lg:*:h-10 pointer-coarse:*:h-10">
                  <SaveCopy key={f.key} url={f.url} dir={props.dir} title={f.name} />
                </div>
              )}
            </div>
            {add && working && f.group === "footage" && (
              <p className="mt-2 text-xs text-muted-foreground">
                The agent is working on the video. You can add footage once it has finished.
              </p>
            )}
          </div>
        </div>
      ) : (
        !props.gone && <p className="text-sm text-muted-foreground">Pick a file to see it here.</p>
      )}
      {/* Always there, so a screen reader hears it change. */}
      <p role="status" className="text-xs text-muted-foreground not-empty:not-first:mt-2">
        {adding
          ? `Adding ${adding} to the timeline. A large recording can take a minute.`
          : props.gone && "This file is gone. It may have been moved, renamed or removed."}
      </p>
    </section>
  );
}

/** A picture to press, a sound's player, or a font drawn in itself. */
function Preview(props: { file: Entry; open: () => void; missing: () => void }) {
  const { file: f } = props;
  // The tab and the dialog can each have a font drawn, so each names its own.
  const font = `library-font${useId().replace(/\W/g, "-")}`;
  if (f.sound) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: music and sounds have no words to caption.
      <audio
        controls
        preload="none"
        src={f.url || undefined}
        aria-label={`Play ${f.name}`}
        className="h-10 w-full shrink-0 @min-[460px]:w-56 @3xl:w-full"
        onError={props.missing}
      />
    );
  }
  if (f.group === "fonts") {
    return (
      <>
        {/* The font itself, drawn from its file. Until it loads, or if it can't, the page's own font shows. */}
        {f.url && <style>{`@font-face{font-family:"${font}";src:url("${f.url}")}`}</style>}
        <p
          aria-hidden
          className="flex shrink-0 items-center overflow-hidden rounded-md border bg-card px-3 py-4 text-2xl leading-snug whitespace-nowrap @min-[460px]:w-56 @3xl:w-full"
          style={{ fontFamily: `"${font}", ui-sans-serif, system-ui, sans-serif` }}
        >
          Aa Bb Cc 123
        </p>
      </>
    );
  }
  const video = f.group !== "pictures";
  return (
    <button
      type="button"
      onClick={props.open}
      aria-label={`${video ? "Play" : "Open"} ${f.name}`}
      className="relative flex aspect-video w-full max-w-[min(19.5rem,44cqh)] shrink-0 items-center justify-center self-start overflow-hidden rounded-md bg-viewer text-on-viewer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background @min-[460px]:w-44 @3xl:w-full @3xl:max-w-none"
    >
      <Thumb file={f} className="object-contain" />
      {video && (
        <span className="absolute inset-0 m-auto flex size-10 items-center justify-center rounded-full bg-viewer/60">
          <Play className="size-4 fill-current" aria-hidden />
        </span>
      )}
    </button>
  );
}
