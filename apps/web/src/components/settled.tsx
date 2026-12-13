import type { Thread } from "@mockingbird/wire";
import { Trash2 } from "lucide-react";
import { useWorkspace } from "@/lib/context";
import { type Ask, Toggle } from "./project-section";
import { Button } from "./ui/button";

/** A project's side chat is never settled by hand, and never listed with the threads. */
const side = (t: Thread) => "side" in t && Boolean(t.side);

/**
 * Every project's settled threads, in one place at the list's foot (#537):
 * a settled thread waits here until it's brought back or deleted.
 */
export function Settled({
  open,
  onToggle,
  onAsk,
}: {
  open: boolean;
  onToggle: () => void;
  onAsk: (a: Ask) => void;
}) {
  const w = useWorkspace();
  const groups = w.state.projects
    .filter((p) => !p.archived)
    .map((p) => ({ project: p, threads: p.threads.filter((t) => t.archived && !side(t)) }))
    .filter((g) => g.threads.length > 0);
  const count = groups.reduce((n, g) => n + g.threads.length, 0);
  return (
    <div>
      <Toggle open={open} onClick={onToggle} label={`Settled threads (${count})`}>
        <span className="flex-1">Settled threads</span>
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
      </Toggle>
      {open && (
        <section
          aria-label="Settled threads"
          className="mt-1 max-h-[40vh] overflow-y-auto rounded-md bg-muted/50 py-1"
        >
          {groups.map(({ project, threads }) => (
            <div key={project.id} className="py-0.5">
              <p className="truncate px-3 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                {project.name}
              </p>
              <ul className="grid">
                {threads.map((t) => (
                  <li key={t.id} className="flex min-w-0 items-center gap-1 pl-3 text-sm">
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
              </ul>
            </div>
          ))}
          {count === 0 && (
            <p className="px-3 py-1.5 text-sm text-muted-foreground">
              None yet. A settled thread waits here until it's brought back.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
