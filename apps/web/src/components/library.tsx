import type { Library, Project } from "@mockingbird/wire";
import { CircleAlert, LoaderCircle, Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import {
  addingTo,
  type Brought,
  dropped,
  folderSaid,
  type Importing,
  importOf,
  onTimeline,
  outcome,
  setImport,
  useImport,
} from "@/lib/library";
import { cn, fileName } from "@/lib/utils";
import { LibraryGroups } from "./library-groups";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

/**
 * A project's library (#392), shown over the page so the thread underneath
 * keeps its conversation and its video.
 */
export function ProjectLibrary({ project, onClose }: { project: Project; onClose: () => void }) {
  // What the library was opened from, which gets the focus back when it closes.
  const opener = useRef(document.activeElement);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-dvh max-w-none flex-col gap-0 rounded-none border-0 p-0 max-sm:w-full sm:h-[85vh] sm:max-w-4xl sm:rounded-lg sm:border"
        onCloseAutoFocus={() => (opener.current as HTMLElement | null)?.focus()}
      >
        <LibraryView project={project} onAdded={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * What a project holds by kind, and the way to bring more files in: in the
 * dialog over the page, or as the Library tab (#663), which has no
 * `onAdded` to close it.
 */
export function LibraryView({ project, onAdded }: { project: Project; onAdded?: () => void }) {
  const w = useWorkspace();
  const [library, setLibrary] = useState<Library>();
  const [failed, setFailed] = useState<string>();
  /** Files on their way in, how many are done of how many, and what became of each. */
  const { busy, results } = useImport(project.id);
  const setBusy = (b: Importing["busy"]) => setImport(project.id, (i) => ({ ...i, busy: b }));
  const setResults = (to: Brought[] | ((all: Brought[]) => Brought[])) =>
    setImport(project.id, (i) => ({
      ...i,
      results: typeof to === "function" ? to(i.results) : to,
    }));
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const Title = onAdded ? DialogTitle : "h2";
  const Description = onAdded ? DialogDescription : "p";
  const asked = useRef(0);

  const load = useCallback(async () => {
    // Only the newest answer is shown: an older one can come back after it.
    const mine = ++asked.current;
    try {
      const l = await w.t.library(project.id);
      if (mine !== asked.current) return;
      setLibrary(l);
      setFailed(undefined);
    } catch (e) {
      if (mine === asked.current) setFailed(e instanceof Error ? e.message : String(e));
    }
  }, [w.t, project.id]);

  useEffect(() => {
    load();
    // Another window, or the agent's own tools one day, may add a file while this is open.
    const off = w.t.subscribe((m) => {
      if (m.type === "library" && m.project === project.id) load();
    });
    return () => void off();
  }, [w.t, project.id, load]);

  // ponytail: one file at a time and counted in files, so a big file shows no movement until
  // it's in. fetch can't say how much of an upload has gone; XMLHttpRequest can, if that's missed.
  const bring = async (things: (File | string)[], folders: string[] = []) => {
    if (things.length + folders.length === 0) return;
    if (importOf(project.id).busy) {
      // Dropped while others are still coming in: said, not swallowed.
      const error = "Wait for the files being added to finish, then add those again.";
      return setResults((all) =>
        all.some((r) => "error" in r && r.error === error) ? all : [...all, { file: "", error }],
      );
    }
    const d = desktop();
    setResults(folders.map((name) => ({ file: name, error: folderSaid(name) })));
    if (things.length === 0) return;
    setBusy({ done: 0, total: things.length });
    for (const [n, thing] of things.entries()) {
      const name = typeof thing === "string" ? fileName(thing) : thing.name;
      try {
        // The desktop app knows where a file is; a browser has to hand the server its bytes.
        const path =
          typeof thing === "string" ? thing : (d?.pathOf(thing) ?? (await w.t.upload(thing)));
        const got = await w.t.addFiles(project.id, [path]);
        setResults((all) => [...all, ...got.map((r) => ({ ...r, asked: name }))]);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        setResults((all) => [...all, { file: name, error: `${name} couldn't be added. ${why}` }]);
      }
      setBusy({ done: n + 1, total: things.length });
    }
    setBusy(undefined);
    load();
  };

  const pick = async () => {
    const d = desktop();
    if (d) bring(await d.pickFiles());
    else picker.current?.click();
  };

  const said = outcome(results);
  // Footage goes on the timeline of the thread that's open, when it's one of this project's.
  const here = project.threads.find((t) => t.id === w.current);
  const add =
    here &&
    (async (name: string) => {
      try {
        const v = await w.t.video(here.id);
        await w.t.edit(here.id, {
          video: addingTo(v, project.name, onTimeline.get(here.id)),
          ops: [{ op: "add", name }],
        });
        onAdded?.();
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        setResults([{ file: name, error: `${name} couldn't be added to the timeline. ${why}` }]);
      }
    });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop area; Add files does the same from the keyboard.
    <div
      data-drop
      className={cn(
        "relative flex min-h-0 flex-1 flex-col sm:rounded-[inherit]",
        dragging && !busy && "ring-2 ring-primary ring-inset",
      )}
      onDragOver={(e) => {
        // Only files can be added: dragged text or a link isn't taken.
        // Taken and refused, not left alone: a browser would open a dropped link over the page.
        e.preventDefault();
        if (!e.dataTransfer.types.includes("Files")) {
          e.dataTransfer.dropEffect = "none";
          return;
        }
        setDragging(true);
      }}
      onDragLeave={(e) => {
        // Moving over something inside the library isn't leaving it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const { files, folders } = dropped(e.dataTransfer);
        bring(files, folders);
      }}
    >
      <header
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b py-3 pl-4 sm:pl-6",
          onAdded ? "pr-12" : "pr-4",
        )}
      >
        <div className="min-w-0 flex-1 basis-48">
          <Title className="break-words text-base font-semibold">Library of {project.name}</Title>
          <Description className="text-xs text-muted-foreground">
            What this project's videos can use. Drop files here to add them.
          </Description>
        </div>
        <Button onClick={pick} disabled={!!busy}>
          <Plus /> Add files
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) bring(Array.from(e.target.files));
            e.target.value = "";
          }}
        />
      </header>
      {busy && (
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-sm sm:px-6">
          <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
          <span className="shrink-0">
            Adding {Math.min(busy.done + 1, busy.total)} of {busy.total}
          </span>
          <span
            role="progressbar"
            aria-label="Adding files"
            aria-valuemin={0}
            aria-valuemax={busy.total}
            aria-valuenow={busy.done}
            className="block h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <span
              className="block h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${(busy.done / busy.total) * 100}%` }}
            />
          </span>
        </div>
      )}
      {results.length > 0 && said.refused.length + said.already.length > 0 && (
        <div className="flex shrink-0 items-start gap-2 border-b px-4 py-2 text-sm sm:px-6">
          <div className="grid min-w-0 flex-1 gap-1">
            {said.refused.length > 0 && (
              <ul role="alert" className="grid gap-1">
                {said.refused.map((sentence, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two files can get the same sentence, and the list only grows.
                  <li key={n} className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                    <span className="min-w-0 break-words">{sentence}</span>
                  </li>
                ))}
              </ul>
            )}
            {said.already.map((sentence, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two files can get the same sentence, and the list only grows.
              <p key={n} className="break-words text-muted-foreground">
                {sentence}
              </p>
            ))}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setResults([])}
            aria-label="Dismiss"
          >
            <X />
          </Button>
        </div>
      )}
      {/* Always there, so a screen reader hears it change. */}
      <p role="status" className="sr-only">
        {busy ? `Adding ${busy.total === 1 ? "1 file" : `${busy.total} files`}` : ""}
      </p>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        {failed && (
          <p role="alert" className="mb-4 text-sm">
            {failed}{" "}
            <Button variant="outline" size="sm" onClick={load}>
              Try again
            </Button>
          </p>
        )}
        {!library && !failed && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Opening the library
          </p>
        )}
        {library && (
          <LibraryGroups
            library={library}
            dir={project.dir}
            add={add}
            working={!!here && (here.running || here.waiting)}
            missing={load}
            change={async (what, file) => {
              try {
                await w.t.changeFile(project.id, what, file);
              } catch (e) {
                // Refused because the file is gone, or used: either way the list may be out of date.
                load();
                return e instanceof Error ? e.message : String(e);
              }
              load();
            }}
          />
        )}
      </div>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/85 text-sm font-medium sm:rounded-lg">
          Drop files to add them to the library
        </div>
      )}
    </div>
  );
}
