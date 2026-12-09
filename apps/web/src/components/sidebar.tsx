import type { Project, Thread } from "@mockingbird/wire";
import {
  Archive,
  Bot,
  Clapperboard,
  Ellipsis,
  FolderOpen,
  Images,
  LoaderCircle,
  Pencil,
  Plus,
  Undo2,
  X,
} from "lucide-react";
import { useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import { nameHint } from "@/lib/names";
import { cn } from "@/lib/utils";
import { AgentsView } from "./agents";
import { NameDialog } from "./name-dialog";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

type Ask = "project" | "folder" | { rename: Thread } | undefined;

/** Why a call to the server didn't work, for the dialog to show under its field, or nothing. */
const failed = async (call: () => Promise<unknown>) => {
  try {
    await call();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

export function Sidebar({ onClose }: { onClose: () => void }) {
  const w = useWorkspace();
  const [ask, setAsk] = useState<Ask>();
  const [agents, setAgents] = useState(false);
  const projects = w.state.projects.filter((p) => !p.archived);

  const addFolder = async () => {
    const d = desktop();
    if (!d) return setAsk("folder");
    const folder = await d.pickFolder();
    if (folder) await w.run(() => w.t.newProject({ folder }));
  };
  const makeProject = (name: string) =>
    failed(async () => {
      const made = await w.t.newProject({ name });
      await w.newThread(made.project);
    });

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 px-4">
        <Clapperboard className="size-5 text-primary" aria-hidden />
        <span className="font-semibold tracking-tight">mockingbird</span>
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto md:hidden"
          onClick={onClose}
          aria-label="Close the list"
        >
          <X />
        </Button>
      </div>
      <div className="grid gap-1 px-3 pb-3">
        <Button
          className="justify-start"
          disabled={w.link !== "up"}
          onClick={() => setAsk("project")}
        >
          <Plus /> New project
        </Button>
        <Button
          variant="ghost"
          className="justify-start"
          disabled={w.link !== "up"}
          onClick={addFolder}
        >
          <FolderOpen /> Open a folder
        </Button>
      </div>
      <nav aria-label="Projects" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {projects.map((p) => (
          <ProjectSection
            key={p.id}
            project={p}
            onRename={(t) => setAsk({ rename: t })}
            onFind={addFolder}
          />
        ))}
      </nav>
      <div className="border-t p-3">
        <Button
          variant="ghost"
          className="w-full justify-start"
          onClick={() => {
            setAgents(true);
            // On a phone the list is a drawer, and the view opens over the page, not over it.
            onClose();
          }}
        >
          <Bot /> Agents
        </Button>
      </div>
      {agents && <AgentsView onClose={() => setAgents(false)} />}
      <NameDialog
        open={ask === "project"}
        onOpenChange={(o) => !o && setAsk(undefined)}
        title="New project"
        description="A project holds one video or several, with their footage and renders."
        label="Name"
        placeholder="Summer trip"
        submit="Create"
        hint={nameHint}
        onSubmit={makeProject}
      />
      <NameDialog
        open={ask === "folder"}
        onOpenChange={(o) => !o && setAsk(undefined)}
        title="Open a folder"
        description="A folder that already holds an edit. Type where it is on this computer."
        label="Folder"
        placeholder="/Users/you/Movies/My edit"
        submit="Open"
        onSubmit={(folder) => failed(() => w.t.newProject({ folder }))}
      />
      <NameDialog
        open={typeof ask === "object"}
        onOpenChange={(o) => !o && setAsk(undefined)}
        title="Rename thread"
        label="Name"
        initial={typeof ask === "object" ? ask.rename.title : ""}
        submit="Rename"
        onSubmit={async (title) =>
          typeof ask === "object"
            ? failed(() => w.t.changeThread(ask.rename.id, { title }))
            : undefined
        }
      />
    </div>
  );
}

function ProjectSection({
  project,
  onRename,
  onFind,
}: {
  project: Project;
  onRename: (t: Thread) => void;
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
            {old.length > 0 && (
              <DropdownMenuItem onSelect={() => setSettled((s) => !s)}>
                <Undo2 />{" "}
                {settled ? "Hide settled threads" : `Show settled threads (${old.length})`}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => w.run(() => w.t.changeProject(project.id, { archived: true }))}
            >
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
          <ThreadRow key={t.id} thread={t} onRename={() => onRename(t)} />
        ))}
        {live.length === 0 && (
          <li className="px-2 py-1.5 text-sm text-muted-foreground">No threads yet.</li>
        )}
      </ul>
      {settled && old.length > 0 && (
        <ul className="mt-1 grid gap-0.5 border-l pl-2" aria-label="Settled threads">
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
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ThreadRow({ thread, onRename }: { thread: Thread; onRename: () => void }) {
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
          <DropdownMenuItem onSelect={onRename}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={async () => {
              const settled = await w.run(async () => {
                await w.t.changeThread(thread.id, { archived: true });
                return true;
              });
              if (settled) w.close(thread.id);
            }}
          >
            <Archive /> Settle
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
