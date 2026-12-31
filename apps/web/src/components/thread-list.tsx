import type { Project } from "@mockingbird/wire";
import {
  Archive,
  ChevronDown,
  ChevronsUpDown,
  Ellipsis,
  FolderOpen,
  FolderPlus,
  Images,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspace } from "@/lib/context";
import { lastUsed } from "@/lib/last";
import { byUse, hints, type Listed, listed, waitingOn } from "@/lib/threads";
import { chatsOf } from "@/lib/use-chats";
import { useNow } from "@/lib/use-now";
import { ALL, type usePicked } from "@/lib/use-picked";
import { cn } from "@/lib/utils";
import { chatName } from "./side-chat";
import { type Ask, called, ProjectName, ThreadRow } from "./thread-row";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

/** Whether a project has a thread in the list, waiting or not. */
const holds = (p: Project) => p.threads.some((t) => !t.archived && !t.side);

/**
 * Every project's threads in one list, each row naming its project, under the
 * ones that wait for the user. The switcher shows one project alone; that's
 * never saved, never hides a thread that waits, and ends when a thread it
 * hides is opened, so nothing stays out of sight.
 */
export function ThreadList({
  picked,
  pick,
  reveal,
  open,
  onAsk,
  onFolder,
}: ReturnType<typeof usePicked> & {
  onAsk: (a: Ask) => void;
  /** Opens a folder: a moved project's by its id, once the user points at where it went (#415). */
  onFolder: (find?: string) => void;
}) {
  const w = useWorkspace();
  const now = useNow();
  const projects = byUse(w.state.projects);
  const archived = w.state.projects.filter((p) => p.archived);
  const hint = hints(projects);
  // One project is as good as picked.
  const only =
    projects.length === 1 ? projects[0] : projects.find((p) => picked !== ALL && p.id === picked);
  const shown = only ? [only] : projects;
  const waiting = waitingOn(projects);
  const threads = listed(projects, only?.id);

  // A side chat has a row only while it waits. The open project's is marked on the side panel.
  const chats = projects
    // A settled thread has no side panel, though the page still counts it as open.
    .filter((p) => !p.threads.some((t) => t.id === w.current && !t.archived))
    .flatMap((project) => {
      const all = chatsOf(project);
      return all
        .filter((t) => t.waiting)
        .map((t) => ({ project, id: t.id, name: chatName(t, all) }));
    });
  const row = (l: Listed) => (
    <ThreadRow
      key={l.thread.id}
      {...l}
      hint={hint.get(l.project.id)}
      now={now}
      onAsk={onAsk}
      onOnly={l.project === only ? undefined : () => pick(l.project.id)}
    />
  );

  const starts = (
    <>
      <Start
        icon={<FolderPlus />}
        onClick={() => onAsk({ kind: "project" })}
        big={!projects.length}
      >
        New project
      </Start>
      <Start icon={<FolderOpen />} onClick={() => onFolder()} big={!projects.length}>
        Open a folder
      </Start>
    </>
  );

  return (
    <>
      <div className="grid gap-2 px-3 pt-1 pb-2">
        {projects.length === 0 && starts}
        {projects.length > 0 && (
          <NewThread
            // The open thread's project first: it's the likeliest.
            projects={projects.toSorted((a, b) => Number(b.id === open) - Number(a.id === open))}
            only={only}
            hint={hint}
          />
        )}
        <div className="flex min-w-0 items-center gap-1 empty:hidden">
          {projects.length > 1 || archived.length > 0 ? (
            <Switcher {...{ projects, archived, only, hint, pick, reveal }} />
          ) : (
            only && (
              <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{only.name}</span>
            )
          )}
          {only && projects.length > 1 && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Show all projects"
              title="Show all projects"
              onClick={() => pick(ALL)}
            >
              <X />
            </Button>
          )}
          {projects.length > 0 && starts}
        </div>
      </div>
      <nav aria-label="Threads" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <Missing projects={shown} hint={hint} onFind={onFolder} onAsk={onAsk} />
        {waiting.length + chats.length > 0 && (
          <section aria-labelledby="needs-you" className="mb-2 border-b pb-2">
            <h2
              id="needs-you"
              className="flex items-center gap-2 px-3 pt-1 pb-1.5 text-(length:--text-label) font-medium"
            >
              <span className="size-1.5 rounded-full bg-warning" aria-hidden /> Needs you
            </h2>
            <ul className="grid gap-0.5">
              {waiting.map(row)}
              {chats.map((c) => (
                <SideChatRow key={c.id} {...c} hint={hint.get(c.project.id)} />
              ))}
            </ul>
          </section>
        )}
        {only && <ProjectBar project={only} onAsk={onAsk} />}
        <ul
          className="recede grid gap-0.5"
          aria-label={only ? `Threads in ${only.name}` : "All threads"}
        >
          {threads.map(row)}
        </ul>
        {projects.length > 0 && !shown.some(holds) && (
          <p className="px-3 py-2 text-sm text-muted-foreground">No threads yet.</p>
        )}
      </nav>
    </>
  );
}

/** Picks the project to show alone, or every one, and brings an archived one back. */
function Switcher({
  projects,
  archived,
  only,
  hint,
  pick,
  reveal,
}: {
  projects: Project[];
  archived: Project[];
  only?: Project;
  hint: Map<string, string>;
} & Pick<ReturnType<typeof usePicked>, "pick" | "reveal">) {
  const w = useWorkspace();
  const all = projects.length ? "All projects" : "No projects";
  const bringBack = async (id: string) => {
    const back = await w.run(async () => {
      await w.t.changeProject(id, { archived: false });
      return true;
    });
    if (back) reveal(id);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 justify-start px-2 text-sm max-md:h-11 pointer-coarse:h-11"
          aria-label={`Showing ${only ? called(only, hint) : all.toLowerCase()}`}
        >
          {/* Cut at its end, unlike in a row: beside the buttons there's no room for all of both. */}
          <span className="truncate">
            {only ? [only.name, hint.get(only.id)].filter(Boolean).join(" · ") : all}
          </span>
          <ChevronsUpDown className="ml-auto text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {projects.length > 0 && (
          <DropdownMenuRadioGroup value={only?.id ?? ALL} onValueChange={pick}>
            {projects.length > 1 && (
              <DropdownMenuRadioItem value={ALL}>{all}</DropdownMenuRadioItem>
            )}
            {projects.map((p) => (
              <DropdownMenuRadioItem key={p.id} value={p.id}>
                <ProjectName name={p.name} hint={hint.get(p.id)} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
        {projects.length > 0 && archived.length > 0 && <DropdownMenuSeparator />}
        {archived.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Archive /> Archived projects ({archived.length})
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {archived.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  disabled={w.link !== "up"}
                  onSelect={() => bringBack(p.id)}
                >
                  <span className="truncate">Bring back {p.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One of the two ways a project comes in: an icon beside the switcher, or with no project yet, a whole button. */
function Start(props: {
  icon: React.ReactNode;
  onClick: () => void;
  big: boolean;
  children: string;
}) {
  const w = useWorkspace();
  return (
    <Button
      variant={props.big ? "outline" : "ghost"}
      size={props.big ? "default" : "icon-sm"}
      className={cn(props.big && "justify-start max-md:h-11 pointer-coarse:h-11")}
      title={props.big ? undefined : props.children}
      disabled={w.link !== "up"}
      onClick={props.onClick}
    >
      {props.icon}
      <span className={cn(!props.big && "sr-only")}>{props.children}</span>
    </Button>
  );
}

/** Starts a thread at once where there's one project to start it in, and else asks which. */
function NewThread({
  projects,
  only,
  hint,
}: {
  projects: Project[];
  only?: Project;
  hint: Map<string, string>;
}) {
  const w = useWorkspace();
  const off = w.link !== "up";
  if (only) {
    return (
      <Button
        data-new-thread
        className="justify-start max-md:h-11 pointer-coarse:h-11"
        disabled={off}
        aria-label={`New thread in ${called(only, hint)}`}
        onClick={() => w.newThread(only.id)}
      >
        <Plus /> New thread
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          data-new-thread
          className="justify-start max-md:h-11 pointer-coarse:h-11"
          disabled={off}
        >
          <Plus /> New thread <ChevronDown className="ml-auto" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
        <DropdownMenuLabel>In which project?</DropdownMenuLabel>
        {projects.map((p) => (
          <DropdownMenuItem
            key={p.id}
            aria-label={`New thread in ${called(p, hint)}`}
            onSelect={() => w.newThread(p.id)}
          >
            <ProjectName name={p.name} hint={hint.get(p.id)} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What can be done with the one project that's showing. */
function ProjectBar({ project, onAsk }: { project: Project; onAsk: (a: Ask) => void }) {
  const w = useWorkspace();
  return (
    <section aria-label={project.name} className="mb-1 flex items-center gap-1">
      <button
        type="button"
        className="row flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-sm text-muted-foreground max-md:min-h-11 pointer-coarse:min-h-11"
        aria-label={`Files of ${project.name}`}
        onClick={() => w.library(project.id)}
      >
        <Images className="size-4 shrink-0" aria-hidden /> Files
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="mr-0.5"
            aria-label={`More for ${project.name}`}
          >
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
    </section>
  );
}

/** The projects whose folder is gone, in one box however many: a drive unplugged can take them all. */
function Missing({
  projects,
  hint,
  onFind,
  onAsk,
}: {
  projects: Project[];
  hint: Map<string, string>;
  onFind: (project: string) => void;
  onAsk: (a: Ask) => void;
}) {
  const w = useWorkspace();
  const missing = projects.filter((p) => p.missing);
  if (!missing.length) return null;
  return (
    <div role="alert" className="mb-2 grid gap-2 rounded-md border px-2.5 py-2 text-sm">
      <p>
        {missing.length === 1
          ? "This project's folder can't be found. If it was moved, point at where it went."
          : "These projects' folders can't be found. If they were moved, point at where they went."}
        {missing.some((p) => !p.removable) &&
          ` If ${missing.length === 1 ? "it's" : "one is"} on a drive, connect the drive.`}
      </p>
      <ul className="grid max-h-40 gap-3 overflow-y-auto">
        {missing.map((p) => (
          <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 flex-1 font-medium">
              <ProjectName name={p.name} hint={hint.get(p.id)} />
            </span>
            <Button
              variant="outline"
              size="sm"
              className="max-md:h-11 pointer-coarse:h-11"
              aria-label={`Find its folder: ${called(p, hint)}`}
              disabled={w.link !== "up"}
              onClick={() => onFind(p.id)}
            >
              <FolderOpen /> Find its folder
            </Button>
            {p.removable && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto max-md:h-11 pointer-coarse:h-11"
                aria-label={`Remove from the list: ${called(p, hint)}`}
                disabled={w.link !== "up"}
                onClick={() => onAsk({ kind: "removeProject", project: p })}
              >
                <Trash2 /> Remove from the list
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A side chat that waits, in a project that isn't open: it opens that project on the chat. */
function SideChatRow(props: { project: Project; id: string; name: string; hint?: string }) {
  const { project } = props;
  const w = useWorkspace();
  return (
    <li className="row flex min-w-0" data-side-chat={project.id}>
      <button
        type="button"
        className="grid min-w-0 flex-1 gap-1 rounded-md px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        // It may take a new thread to open the project, which needs the engine.
        disabled={!lastUsed([project]) && w.link !== "up"}
        onClick={() => w.sideChat(project.id, props.id)}
      >
        <span className="truncate text-sm">{props.name}</span>{" "}
        <span className="flex min-w-0 text-(length:--text-label) text-muted-foreground">
          <span className="shrink-0 whitespace-pre">Side chat · </span>
          <ProjectName name={project.name} hint={props.hint} />
        </span>
      </button>
    </li>
  );
}
