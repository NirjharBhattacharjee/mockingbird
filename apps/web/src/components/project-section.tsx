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
import { useRef } from "react";
import { useWorkspace } from "@/lib/context";
import { useSlide } from "@/lib/slide";
import { NeedsYou } from "./side-chat";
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
  | { kind: "folder"; find?: string }
  | { kind: "pick"; find?: string }
  | { kind: "rename"; thread: Thread }
  | { kind: "delete"; thread: Thread }
  /** `left` are the videos an earlier keep left out (#1186), by name. */
  | { kind: "settle"; thread: Thread; left?: string[] }
  | { kind: "renameProject"; project: Project }
  | { kind: "archive"; project: Project };

/** A row that opens or closes a list under it. */
export function Toggle({
  open,
  onClick,
  label,
  children,
}: {
  open: boolean;
  onClick: () => void;
  /** What a screen reader says, when the words shown leave something out. */
  label?: string;
  children: React.ReactNode;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      className="row flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm text-muted-foreground"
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
  const live = project.threads.filter((t) => !t.archived && !t.side);
  // A side chat has no row of its own. The open project's is marked on the side panel's icon.
  const asks =
    project.threads.some((t) => t.side && t.waiting) &&
    // A settled one has no side panel, though the page still counts it as open.
    !project.threads.some((t) => t.id === w.current && !t.archived);
  return (
    <section className="mt-3" aria-label={project.name}>
      <div className="group flex items-center gap-1 py-1 pl-2">
        <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{project.name}</h2>
        {asks && <NeedsYou className="shrink-0" />}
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
        className="row flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm text-muted-foreground"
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
    </section>
  );
}

function ThreadRow({ thread, onAsk }: { thread: Thread; onAsk: (a: Ask) => void }) {
  const w = useWorkspace();
  const active = w.current === thread.id;
  const row = useRef<HTMLLIElement>(null);
  useSlide(row, active);
  return (
    // min-w-0: a grid's rows are as wide as their words unless told otherwise, and a long title must be cut.
    <li ref={row} className="row group flex min-w-0 items-center" data-picked={active}>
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
              if (video?.canKeep || video?.refused) {
                const left = video.takes?.filter((v) => v.out).flatMap((v) => v.names);
                return onAsk({ kind: "settle", thread, left });
              }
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
