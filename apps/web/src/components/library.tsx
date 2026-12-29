import type { Library, Project } from "@mockingbird/wire";
import { CircleAlert, LoaderCircle, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import { useRefocus } from "@/lib/layout";
import {
  addingTo,
  type Brought,
  type Changing,
  dropped,
  type Entry,
  folderSaid,
  follow,
  type GroupKey,
  groupsOf,
  type Importing,
  importOf,
  onTimeline,
  outcome,
  type Picked,
  setImport,
  useImport,
} from "@/lib/library";
import { cn, fileName } from "@/lib/utils";
import { FileDetail } from "./files/detail";
import { FileTree } from "./files/tree";
import { Viewer } from "./files/viewer";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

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
        onOpenAutoFocus={(e) => {
          // The search is first in line, and on a touch screen it would bring up the keyboard.
          if (!matchMedia("(pointer: coarse)").matches) return;
          e.preventDefault();
          (e.target as HTMLElement).focus();
        }}
        onEscapeKeyDown={(e) => {
          // Escape in a search clears it first (the field does that); the next one closes the library.
          const at = e.target;
          if (at instanceof HTMLInputElement && at.type === "search" && at.value)
            e.preventDefault();
        }}
        onCloseAutoFocus={() => (opener.current as HTMLElement | null)?.focus()}
      >
        <LibraryView project={project} onAdded={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * What a project holds as a tree of files, a preview of the one picked, and
 * the way to bring more files in: in the dialog over the page, or as the
 * Files tab (#663), which has no `onAdded` to close it. Out of sight, as when
 * another tab is picked (`showing`), a sound that's playing pauses.
 */
export function LibraryView(props: { project: Project; onAdded?: () => void; showing?: boolean }) {
  const { project, onAdded, showing = true } = props;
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
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  /** The groups open, once the library is in; and those shut by hand while a search has them all open. */
  const [open, setOpen] = useState<ReadonlySet<GroupKey>>();
  const [shut, setShut] = useState<ReadonlySet<GroupKey>>(new Set());
  const [picked, setPicked] = useState<Picked>();
  const changing = useRef<Changing>(undefined);
  const [viewing, setViewing] = useState<Entry>();
  const root = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  useEffect(() => {
    if (!showing) root.current?.querySelector("audio")?.pause();
  }, [showing]);
  const find = (q: string) => {
    setQuery(q);
    setShut(new Set());
  };

  const load = useCallback(async () => {
    // Only the newest answer is shown: an older one can come back after it.
    const mine = ++asked.current;
    // A change made here is spent by the first answer asked for after it. One asked for sooner
    // may not have it yet, and the server's own word of it can come before or after its reply.
    const spent = changing.current?.done && changing.current;
    try {
      const l = await w.t.library(project.id);
      if (mine !== asked.current) return;
      const change = changing.current;
      setLibrary(l);
      setPicked((p) => follow(p, l, change));
      if (spent && change === spent) changing.current = undefined;
      const first = groupsOf(l).find((g) => g.files.length > 0)?.key ?? "footage";
      setOpen((o) => o ?? new Set([first]));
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
        // A file that simply came in gets no sentence, so its group opens to show it.
        const kinds = got.flatMap((r) => ("error" in r ? [] : [r.kind]));
        if (kinds.length) {
          setOpen((o) => new Set([...(o ?? []), ...kinds]));
          find("");
        }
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
        // It may have gone from the disk since the list was read.
        load();
      }
    });

  const groups = library && groupsOf(library, query);
  const has = (key?: string) =>
    library &&
    groupsOf(library)
      .flatMap((g) => g.files)
      .find((f) => f.key === key);
  const file = has(picked?.key);
  // The last row went, and the keyboard with it: it goes to Clear the search, and back to the tree
  // when there are rows again. Not while a viewer is open, which keeps the keyboard.
  useRefocus(
    !viewing && groups?.length === 0,
    () =>
      root.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"], [data-clear]') ??
      null,
  );
  const searching = query.trim() !== "";
  const isOpen = (g: GroupKey) => (searching ? !shut.has(g) : !!open?.has(g));
  const toggle = (g: GroupKey) => {
    const turned = (all?: ReadonlySet<GroupKey>) => {
      const next = new Set(all);
      if (!next.delete(g)) next.add(g);
      return next;
    };
    if (searching) setShut(turned);
    else setOpen(turned);
  };
  /** Full size over the page, or for a sound, its player started or stopped. */
  const openFile = (f: Entry) => {
    if (f.sound) {
      const player = root.current?.querySelector("audio");
      if (player?.paused) player.play().catch(() => {});
      else player?.pause();
    } else if (f.group !== "fonts") setViewing(f);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop area; Add files does the same from the keyboard.
    <div
      ref={root}
      data-drop
      className={cn(
        "@container relative flex min-h-0 flex-1 flex-col sm:rounded-[inherit]",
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
      <header className="shrink-0 border-b px-3 py-2">
        {onAdded ? (
          <div className="py-1 pr-10 pl-1">
            <DialogTitle className="break-words text-base font-semibold">
              Files of {project.name}
            </DialogTitle>
            <DialogDescription className="pb-1 text-xs">
              What this project's videos can use. Drop files here to add them.
            </DialogDescription>
          </div>
        ) : (
          <h2 className="sr-only">Files of {project.name}</h2>
        )}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={search}
              type="search"
              aria-label="Find a file"
              placeholder="Find a file"
              className="pl-8 max-lg:h-10 pointer-coarse:h-10"
              value={query}
              onChange={(e) => find(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || !query) return;
                e.preventDefault();
                find("");
              }}
            />
          </div>
          <Button
            variant="ghost"
            className="px-3 max-lg:h-10 pointer-coarse:h-10"
            onClick={pick}
            disabled={!!busy}
          >
            <Plus /> Add files
          </Button>
        </div>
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
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-sm">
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
        <div className="flex shrink-0 items-start gap-2 border-b px-4 py-2 text-sm">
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
      {/* Its height is known to what's in it, so a picture leaves room for the tree when the panel is short. */}
      <div className="flex min-h-0 flex-1 flex-col [container-type:size] @3xl:flex-row">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto p-2">
          {failed && (
            <p role="alert" className="p-2 text-sm">
              {failed}{" "}
              <Button variant="outline" size="sm" onClick={load}>
                Try again
              </Button>
            </p>
          )}
          {!library && !failed && (
            <p className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Opening the files
            </p>
          )}
          {groups && groups.length > 0 && (
            <FileTree
              groups={groups}
              picked={file?.key}
              covered={!!viewing}
              isOpen={isOpen}
              toggle={toggle}
              pick={(key) => {
                changing.current = undefined;
                setPicked({ key });
              }}
              open={openFile}
            />
          )}
          {/* Always there, so a screen reader hears it change. */}
          <p role="status" className="px-2 text-sm text-muted-foreground">
            {groups?.length === 0 && "No files match."}
          </p>
          {groups?.length === 0 && (
            <Button
              data-clear
              variant="outline"
              className="m-2 max-lg:h-10 pointer-coarse:h-10"
              onClick={() => {
                find("");
                search.current?.focus();
              }}
            >
              Clear the search
            </Button>
          )}
        </div>
        {library && (
          <FileDetail
            file={file}
            gone={!!picked?.gone}
            dir={project.dir}
            add={add}
            working={!!here && (here.running || here.waiting)}
            open={openFile}
            missing={load}
            change={async (what, f) => {
              const before = groupsOf(library).flatMap((g) => g.files.map((x) => x.key));
              const mine: Changing = { key: `${f.kind}/${f.name}`, to: f.to, before };
              changing.current = mine;
              try {
                await w.t.changeFile(project.id, what, f);
                mine.done = true;
              } catch (e) {
                // Refused because the file is gone, or used: either way the list may be out of date.
                changing.current = undefined;
                load();
                return e instanceof Error ? e.message : String(e);
              }
              load();
            }}
          />
        )}
      </div>
      {viewing && (
        <Viewer
          key={viewing.key}
          file={viewing}
          gone={!has(viewing.key)}
          missing={load}
          onClose={() => setViewing(undefined)}
        />
      )}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/85 text-sm font-medium sm:rounded-lg">
          Drop files to add them
        </div>
      )}
    </div>
  );
}
