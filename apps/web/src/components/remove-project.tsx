import type { Project, Stays } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { dropAgentGrades } from "@/lib/agent-grades";
import { useWorkspace } from "@/lib/context";
import { few } from "@/lib/few";
import { dropGrades } from "@/lib/grade-draft";
import { Confirm, failed } from "./confirm";
import { FileList } from "./staying";

/** How many files are named; the rest are a number, as for one thread. */
const NAMED = 5;

const count = (n: number, what: string) => (n ? [`${n} ${what}${n === 1 ? "" : "s"}`] : []);

/** What goes with it, by number: the only one it has needs none. */
function goes(threads: number, chats: number): string {
  if (threads + chats === 1) return `its ${chats ? "side chat" : "thread"} and its conversation`;
  const both = [...count(threads, "thread"), ...count(chats, "side chat")];
  return `its ${both.join(" and ")} and their conversations`;
}

/**
 * Takes a project whose folder was deleted off the list (#1362). Its versions went with its folder,
 * so nothing says which of its threads' edits were kept: the dialog says they all go, and names the
 * videos and big files in them. Undefined while it's shut.
 */
export function RemoveProject({ project, onClose }: { project?: Project; onClose: () => void }) {
  const w = useWorkspace();
  const { t } = w;
  const [said, setSaid] = useState<{ id: string; title: string; stays?: Stays }[]>([]);
  useEffect(() => {
    setSaid([]);
    let shut = false;
    few(
      project?.threads ?? [],
      async ({ id, title }) => {
        const stays = await t.stays(id, "delete").catch(() => undefined);
        if (!shut) setSaid((all) => [...all, { id, title: title || "New thread", stays }]);
      },
      () => shut,
      1, // the server looks at one at a time, so more would only keep everything else waiting
    );
    return () => {
      shut = true;
    };
  }, [t, project]);

  const threads = project?.threads ?? [];
  const asked = said.length >= threads.length;
  const chats = threads.filter((x) => x.side).length;
  const files = said
    .flatMap(({ id, title, stays }) =>
      (stays?.files ?? []).map((f) => ({ ...f, under: title, of: id })),
    )
    .sort((a, b) => b.bytes - a.bytes);
  const more =
    said.reduce((n, { stays }) => n + (stays?.more ?? 0), 0) + Math.max(0, files.length - NAMED);
  return (
    <Confirm
      open={!!project}
      onOpenChange={(o) => !o && onClose()}
      title={`Remove ${project?.name ?? ""} from the list?`}
      action="Remove"
      danger
      next="#sidebar [data-new-thread]"
      wait={!asked}
      more={
        threads.length > 0 && (
          <div className="grid gap-2 text-sm">
            <p>
              Every edit, video and file in {threads.length === 1 ? "it" : "them"} goes too, and may
              be nowhere else{files.length > 0 ? ". Among them:" : "."}
            </p>
            {files.length > 0 && <FileList files={files.slice(0, NAMED)} more={more} />}
            {!asked && <p className="text-muted-foreground">Checking what they hold…</p>}
          </div>
        )
      }
      onConfirm={async () => {
        if (!project) return;
        const no = await failed(() => t.removeProject(project.id));
        if (!no) {
          for (const { id } of threads) {
            dropGrades(id);
            dropAgentGrades(id);
            w.close(id);
          }
        }
        return no;
      }}
    >
      Its folder isn't where it was. If you moved it, open it from its new place instead.{" "}
      {threads.length > 0
        ? `Removing it deletes ${goes(threads.length - chats, chats)} for good.`
        : "It has no threads, so nothing else is deleted."}
    </Confirm>
  );
}
