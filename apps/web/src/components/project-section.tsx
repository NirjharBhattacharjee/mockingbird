import type { Project, Thread } from "@mockingbird/wire";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  Images,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/lib/context";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

/** What the list asks the user about in a dialog. */
export type Ask =
  | { kind: "project" }
  | { kind: "folder" }
  | { kind: "pick" }
  | { kind: "rename"; thread: Thread }
  | { kind: "delete"; thread: Thread }
  | { kind: "settle"; thread: Thread }
  | { kind: "renameProject"; project: Project }
  | { kind: "archive"; project: Project };

/** A row that opens or closes a list under it. */
export function Toggle({
  open,
  onClick,
  children,
}: {
  open: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={open}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onClick}
    >
      <Chevron className="size-4 shrink-0" aria-hidden /> {children}
    </button>
  );
}

export function ProjectSection({
  project,
  onAsk,
  onFind,
}: {
  project: Project;
  onAsk: (a: Ask) => void;
  /** Opens a folder: the moved project's, once the user points at where it went (#415). */
  onFind: () => void;
}) {
  const w = useWorkspace();
  const [settled, setSettled] = useState(false);
  const live = project.threads.filter((t) => !t.archived);
  const old = project.threads.filter((t) => t.archived);
  return (
    <section className="mt-3" aria-label={project.name}>
      <div className="group flex items-center gap-1 py-1 pl-2">
        <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{project.name}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`New thread in ${project.name}`}
          disabled={w.link !== "up"}
          onClick={() => w.newThread(project.id)}
        >
          <Plus />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for ${project.name}`}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onAsk({ kind: "renameProject", project })}>
              <Pencil /> Rename project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAsk({ kind: "archive", project })}>
              <Archive /> Archive project
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {project.missing && (
        <div role="alert" className="mx-2 my-1 grid gap-2 rounded-md border px-2.5 py-2 text-sm">
          <p>This project's folder can't be found. If it was moved, point at where it went.</p>
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={w.link !== "up"}
            onClick={onFind}
          >
            <FolderOpen /> Find its folder
          </Button>
        </div>
      )}
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Library of ${project.name}`}
        onClick={() => w.library(project.id)}
      >
        <Images className="size-4 shrink-0" aria-hidden /> Library
      </button>
      <ul className="grid gap-0.5">
        {live.map((t) => (
          <ThreadRow key={t.id} thread={t} onAsk={onAsk} />
        ))}
        {live.length === 0 && (
          <li className="px-2 py-1.5 text-sm text-muted-foreground">No threads yet.</li>
        )}
      </ul>
      {/* Always there, so settled threads can be found before any is (#410). */}
      <Toggle open={settled} onClick={() => setSettled((s) => !s)}>
        Settled threads ({old.length})
      </Toggle>
      {settled && (
        <ul className="grid gap-0.5 border-l ml-2 pl-2" aria-label="Settled threads">
          {old.map((t) => (
            <li
              key={t.id}
              className="flex min-w-0 items-center gap-1 pl-2 text-sm text-muted-foreground"
            >
              <span className="min-w-0 flex-1 truncate">{t.title || "New thread"}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => w.run(() => w.t.changeThread(t.id, { archived: false }))}
              >
                Bring back
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${t.title}`}
                onClick={() => onAsk({ kind: "delete", thread: t })}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
          {old.length === 0 && (
            <li className="px-2 py-1.5 text-sm text-muted-foreground">
              None yet. A settled thread waits here until it's brought back.
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function ThreadRow({ thread, onAsk }: { thread: Thread; onAsk: (a: Ask) => void }) {
  const w = useWorkspace();
  const active = w.current === thread.id;
  return (
    <li
      className={cn(
        // min-w-0: a grid's rows are as wide as their words unless told otherwise, and a long title must be cut.
        "group flex min-w-0 items-center rounded-md hover:bg-accent",
        active && "bg-accent text-accent-foreground",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-current={active ? "page" : undefined}
        onClick={() => w.open(thread.id)}
      >
        <span className="min-w-0 flex-1 truncate">{thread.title || "New thread"}</span>
        {thread.waiting ? (
          <span className="shrink-0 rounded-full bg-warning/20 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
            Needs you
          </span>
        ) : (
          thread.running && (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin text-muted-foreground"
              aria-label="Working"
            />
          )
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={`More for ${thread.title || "this thread"}`}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onAsk({ kind: "rename", thread })}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={async () => {
              // An edit never kept stays with the thread, out of sight: asked first (#441).
              const video = await w.t.video(thread.id).catch(() => undefined);
              if (video?.canKeep) return onAsk({ kind: "settle", thread });
              const settled = await w.run(async () => {
                await w.t.changeThread(thread.id, { archived: true });
                return true;
              });
              if (settled) w.close(thread.id);
            }}
          >
            <Archive /> Settle
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAsk({ kind: "delete", thread })}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
