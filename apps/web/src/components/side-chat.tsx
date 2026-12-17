import type { Project, Thread } from "@mockingbird/wire";
import { LoaderCircle, MessagesSquare } from "lucide-react";
import { useWorkspace } from "@/lib/context";
import { useDraft } from "@/lib/drafts";
import { useItems } from "@/lib/use-items";
import { Composer } from "./composer";
import { Conversation } from "./conversation";

const STARTERS = ["What has the agent changed so far?", "Suggest a title for this video"];

const UNNAMED = /^New thread( \d+)?$/;

/**
 * A side chat's name: its first message, once it has one. Until then it's
 * numbered among `threads`' side chats with none, oldest first, so two
 * empty ones don't read the same.
 */
export function chatName(t: Thread | undefined, threads: Thread[]) {
  if (t && !UNNAMED.test(t.title)) return t.title;
  const empty = threads
    .filter((x) => x.side && UNNAMED.test(x.title))
    .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id));
  const n = t ? empty.findIndex((x) => x.id === t.id) : -1;
  return n > 0 ? `Side chat ${n + 1}` : "Side chat";
}

/** A mark that something waits on you, for a tab or a button that holds it. */
export const NeedsYou = ({ className = "ml-1.5 inline-block" }: { className?: string }) => (
  <>
    <span className={`${className} size-1.5 rounded-full bg-warning`} aria-hidden />
    <span className="sr-only"> needs you</span>
  </>
);

/**
 * One of the project's side chats (#540, #664), a thread of its own that
 * works while the open thread's agent does. A tab is opened on one only once
 * the server lists it, and closed when it's deleted.
 */
export function SideChat(props: { project: Project; thread: string }) {
  const side = props.project.threads.find((t) => t.id === props.thread && t.side);
  if (!side) {
    return (
      <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Opening the side chat
      </p>
    );
  }
  return <Chat key={side.id} thread={side} project={props.project} />;
}

function Chat({ thread, project }: { thread: Thread; project: Project }) {
  const w = useWorkspace();
  const items = useItems(w.t, thread.id);
  // Kept by thread outside this view, so a move to the dock, a reload or a failed send doesn't lose it.
  const [draft, setDraft] = useDraft(thread.id);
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
