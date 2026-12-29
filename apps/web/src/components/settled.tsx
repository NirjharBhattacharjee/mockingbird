import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { useWorkspace } from "@/lib/context";
import { hints, settledOf } from "@/lib/threads";
import { type Ask, ProjectName } from "./thread-row";
import { Button } from "./ui/button";

/**
 * Every project's settled threads, in one place at the list's foot (#537):
 * a settled thread waits here, with its project's name, until it's brought
 * back or deleted. A project's side chat is never listed.
 */
export function Settled({
  open,
  onToggle,
  onAsk,
  onBack,
}: {
  open: boolean;
  onToggle: () => void;
  onAsk: (a: Ask) => void;
  /** A thread of this project is back in the list. */
  onBack: (project: string) => void;
}) {
  const w = useWorkspace();
  const settled = settledOf(w.state.projects);
  const hint = hints(w.state.projects);
  const count = settled.length;
  const bringBack = async (thread: string, project: string) => {
    const back = await w.run(async () => {
      await w.t.changeThread(thread, { archived: false });
      return true;
    });
    if (back) onBack(project);
  };
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Settled threads: ${count}`}
        className="row flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm text-muted-foreground"
        onClick={onToggle}
      >
        <Chevron className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">Settled threads</span>{" "}
        <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
      </button>
      {open && (
        <section
          aria-label="Settled threads"
          className="mt-1 max-h-[40vh] overflow-y-auto rounded-md bg-muted/50 py-1"
        >
          <ul className="grid">
            {settled.map(({ thread: t, project }) => (
              <li key={t.id} className="flex min-w-0 items-center gap-1 py-0.5 pl-3 text-sm">
                <span className="grid min-w-0 flex-1">
                  <span className="truncate">{t.title || "New thread"}</span>{" "}
                  <span className="flex min-w-0 text-(length:--text-label) text-muted-foreground">
                    <ProjectName name={project.name} hint={hint.get(project.id)} />
                  </span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => bringBack(t.id, project.id)}>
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
