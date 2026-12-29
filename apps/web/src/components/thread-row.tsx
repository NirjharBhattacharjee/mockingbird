import type { Project, Thread } from "@mockingbird/wire";
import {
  Archive,
  Ellipsis,
  Images,
  ListFilter,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useRef } from "react";
import { useWorkspace } from "@/lib/context";
import { useSlide } from "@/lib/slide";
import { ago, type Listed } from "@/lib/threads";
import { cn } from "@/lib/utils";
import { AgentLogo } from "./agent-logo";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  | { kind: "archive"; project: Project }
  | { kind: "deleteSettled"; threads: Thread[] }
  | { kind: "removeProject"; project: Project };

/** A project's name, with what tells it from another of the same name. A long name is cut before that is. */
export function ProjectName({ name, hint }: { name: string; hint?: string }) {
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name}</span>
      {hint && <span className="max-w-28 shrink-0 truncate whitespace-pre"> · {hint}</span>}
    </span>
  );
}

/** The same in words, for a label. */
export const called = (p: Project, hint: Map<string, string>) =>
  [p.name, hint.get(p.id)].filter(Boolean).join(", ");

/** One thread: what it's called and when it last moved, over its project and its agent. */
export function ThreadRow({
  thread,
  project,
  hint,
  now,
  onAsk,
  onOnly,
}: Listed & {
  hint?: string;
  now: number;
  onAsk: (a: Ask) => void;
  /** Shows this thread's project alone; missing when it already is. */
  onOnly?: () => void;
}) {
  const w = useWorkspace();
  const active = w.current === thread.id;
  const row = useRef<HTMLLIElement>(null);
  useSlide(row, active);
  const title = thread.title || "New thread";
  const time = ago(thread.updatedAt, now);
  const agent = w.state.agents.find((a) => a.id === thread.agent)?.name ?? thread.agent;

  const settle = async () => {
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
  };

  return (
    // min-w-0: a grid's rows are as wide as their words unless told otherwise, and a long title must be cut.
    <li
      ref={row}
      className="row group relative flex min-w-0"
      data-picked={active}
      data-project={project.id}
    >
      <button
        type="button"
        className="grid min-w-0 flex-1 gap-1 rounded-md py-2 pr-2.5 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:pr-12 pointer-coarse:pr-12"
        aria-current={active ? "page" : undefined}
        title={[
          title,
          project.name,
          [agent, thread.model, thread.effort].filter(Boolean).join(", "),
        ].join("\n")}
        onClick={() => w.open(thread.id)}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-sm", active && "font-medium")}>
            {title}
          </span>{" "}
          {/* Unseen under the menu's button where that covers it, but still read out. */}
          <time
            dateTime={new Date(thread.updatedAt).toISOString()}
            className="shrink-0 text-(length:--text-label) text-muted-foreground tabular-nums md:not-pointer-coarse:group-focus-within:opacity-0 md:not-pointer-coarse:group-hover:opacity-0 md:not-pointer-coarse:group-has-data-[state=open]:opacity-0"
          >
            <span aria-hidden>{time.short}</span>
            <span className="sr-only">{time.words}</span>
          </time>
        </span>{" "}
        <span className="flex min-w-0 items-center gap-1.5 text-(length:--text-label) text-muted-foreground">
          {/* One that waits is under Needs you, which says so for it. */}
          {thread.running && !thread.waiting && (
            <LoaderCircle
              className="size-3 shrink-0 animate-spin"
              role="img"
              aria-label="Working"
            />
          )}{" "}
          <ProjectName name={project.name} hint={hint} />{" "}
          <AgentLogo id={thread.agent} name={agent} className="ml-auto" />
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            // Over the time, which gives way to it. A finger can't hover, so there it always shows.
            className="absolute top-1 right-1 size-6 opacity-0 focus-visible:ring-offset-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 max-md:top-1.5 max-md:opacity-100 pointer-coarse:top-1.5 pointer-coarse:opacity-100"
            aria-label={`More for ${title}`}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onAsk({ kind: "rename", thread })}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={settle}>
            <Archive /> Settle
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={w.link !== "up"} onSelect={() => w.newThread(project.id)}>
            <Plus /> <span className="truncate">New thread in {project.name}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => w.library(project.id)}>
            <Images /> <span className="truncate">Files of {project.name}</span>
          </DropdownMenuItem>
          {onOnly && (
            <DropdownMenuItem onSelect={onOnly}>
              <ListFilter /> <span className="truncate">Show only {project.name}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onAsk({ kind: "delete", thread })}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
