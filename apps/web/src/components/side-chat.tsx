import type { Project, Thread } from "@mockingbird/wire";
import { LoaderCircle, MessagesSquare, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { storeDraft, storedDraft } from "@/lib/drafts";
import { useItems } from "@/lib/use-items";
import { Composer, type Draft, EMPTY } from "./composer";
import { Conversation } from "./conversation";
import { Button } from "./ui/button";

const STARTERS = ["What has the agent changed so far?", "Suggest a title for this video"];

/** The project the open thread is in, or the first one in the list. */
function openProject(projects: Project[], current?: string) {
  const live = projects.filter((p) => !p.archived);
  return live.find((p) => p.threads.some((t) => t.id === current)) ?? live[0];
}

/** The open project's side chat is waiting on an answer. */
export const sideWaiting = (projects: Project[], current?: string) =>
  !!openProject(projects, current)?.threads.some((t) => t.side && !t.archived && t.waiting);

/** A mark that something waits on you, for a tab or a button that holds it. */
export const NeedsYou = ({ className = "ml-1.5 inline-block" }: { className?: string }) => (
  <>
    <span className={`${className} size-1.5 rounded-full bg-warning`} aria-hidden />
    <span className="sr-only"> needs you</span>
  </>
);

/**
 * The sidebar's Chat tab: the open project's side chat (#540), a thread of
 * its own that works while the open thread's agent does. It's made the first
 * time the tab shows a project without one. A tab passes the project it
 * belongs to (#663), so it never shows another project's chat.
 */
export function SideChat(props: { project?: string }) {
  const w = useWorkspace();
  const project = props.project
    ? w.state.projects.find((p) => p.id === props.project && !p.archived)
    : openProject(w.state.projects, w.current);
  const side = project?.threads.find((t) => t.side && !t.archived);
  const asked = useRef(new Set<string>());
  // The project whose side chat couldn't be made, until Try again asks once more.
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!project || side || w.link !== "up" || asked.current.has(project.id)) return;
    if (failed === project.id) return;
    const id = project.id;
    asked.current.add(id);
    // Not through w.run: a failure here is this tab's own, so it raises no app-wide error to outlive Try again.
    w.t.newThread(id, { side: true }).catch(() => {
      asked.current.delete(id);
      setFailed(id);
    });
  }, [w, project, side, failed]);

  if (!project) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">Start a project to chat.</p>;
  }
  if (!side && failed === project.id) {
    return (
      <div role="alert" className="grid justify-items-start gap-2 px-4 py-6 text-sm">
        <p className="text-muted-foreground">The side chat couldn't be opened.</p>
        <Button variant="outline" size="sm" onClick={() => setFailed(undefined)}>
          <RotateCcw /> Try again
        </Button>
      </div>
    );
  }
  if (!side) {
    return (
      <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Opening the side chat
      </p>
    );
  }
  return <Chat key={side.id} thread={side} project={project} />;
}

function Chat({ thread, project }: { thread: Thread; project: Project }) {
  const w = useWorkspace();
  const items = useItems(w.t, thread.id);
  // Kept by thread as the open thread's is, so switching tabs or reloading doesn't lose it.
  const [draft, setDraft] = useState<Draft>(() => ({ ...EMPTY, text: storedDraft(thread.id) }));
  useEffect(() => storeDraft(thread.id, draft.text), [thread.id, draft.text]);
  return (
    <section
      aria-label={`Side chat in ${project.name}`}
      className="flex min-h-0 flex-1 flex-col transition-opacity duration-(--dur-2) ease-(--ease-out) starting:opacity-0"
    >
      <Conversation
        key={thread.id}
        thread={thread}
        items={items}
        label="Side chat"
        className="gap-3 px-3 py-3 md:px-3"
      >
        {items.length === 0 && (
          <div className="grid gap-3 py-4 text-sm">
            <div className="flex items-center gap-2 font-medium">
              <MessagesSquare className="size-4 text-primary" aria-hidden />
              Side chat · {project.name}
            </div>
            <p className="text-muted-foreground">
              Ask anything while the agent works on your video. This chat has its own copy of the
              edit, so it never changes the open thread's work.
            </p>
            <div className="grid gap-1.5">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="tile px-3 py-1.5 text-left text-sm"
                  onClick={() => setDraft((d) => (d.sending ? d : { ...d, text: s }))}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
      </Conversation>
      <div className="shrink-0 px-2 pb-2">
        <Composer
          thread={thread}
          draft={draft}
          update={setDraft}
          id="side-message"
          placeholder="Ask on the side"
        />
      </div>
    </section>
  );
}
