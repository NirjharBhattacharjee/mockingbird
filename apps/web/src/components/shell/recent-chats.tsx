import type { Project, Thread } from "@mockingbird/wire";
import { MessagesSquare, Trash2 } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/lib/context";
import { Confirm, failed } from "../confirm";
import { chatName, NeedsYou } from "../side-chat";
import { useStaying } from "../staying";

const ROW = "rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The picker's list of the project's side chats, the latest first (#664).
 * Closing a chat's tab keeps it, so it's opened again from here, or deleted.
 */
export function RecentChats(props: { project: Project; open: (thread: string) => void }) {
  const w = useWorkspace();
  const [doomed, setDoomed] = useState<Thread>();
  const staying = useStaying(doomed?.id, "delete");
  const chats = props.project.threads.filter((t) => t.side);
  return (
    <section aria-labelledby="recent-chats" className="mt-4 grid gap-0.5">
      <h3 id="recent-chats" className="px-3 pb-1 text-xs font-medium text-muted-foreground">
        Side chats
      </h3>
      {chats.map((t) => (
        <div key={t.id} className="flex items-center gap-1">
          <button
            type="button"
            className={`${ROW} flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-(length:--text-panel)`}
            onClick={() => props.open(t.id)}
          >
            <MessagesSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{chatName(t, chats)}</span>
            {t.waiting && <NeedsYou />}
          </button>
          <button
            type="button"
            aria-label={`Delete ${chatName(t, chats)}`}
            title="Delete"
            className={`${ROW} grid size-8 shrink-0 place-items-center text-muted-foreground`}
            onClick={() => setDoomed(t)}
          >
            <Trash2 className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
      <p className="px-3 pt-2 text-xs text-muted-foreground">
        {chats.length ? "" : "None yet. "}Each side chat has its own copy of the edit and its own
        agent session, so several running at once use your plan faster.
      </p>
      <Confirm
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(undefined)}
        title={`Delete ${chatName(doomed, chats)}?`}
        action="Delete"
        danger
        more={staying.list}
        wait={!staying.asked}
        onConfirm={async () => (doomed ? failed(() => w.t.deleteThread(doomed.id)) : undefined)}
      >
        Its messages and its copy of the edit are deleted for good. The video and the other chats
        stay.
      </Confirm>
    </section>
  );
}
