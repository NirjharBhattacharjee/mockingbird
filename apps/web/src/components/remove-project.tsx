import type { Project, Stays } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { few } from "@/lib/few";
import { dropGrades } from "@/lib/grade-draft";
import { Confirm, failed } from "./confirm";
import { FileList } from "./staying";

/** How many files are named; the rest are a number, as for one thread. */
const NAMED = 5;

const count = (n: number, what: string) => (n ? [`${n} ${what}${n === 1 ? "" : "s"}`] : []);

/**
 * Takes a project whose folder was deleted off the list (#1362). Its versions went with its folder,
 * so nothing says which of its threads' edits were kept: the dialog says they all go, and names the
 * videos and big files in them. Undefined while it's shut.
 */
export function RemoveProject({ project, onClose }: { project?: Project; onClose: () => void }) {
  const w = useWorkspace();
  const { t } = w;
  const [said, setSaid] = useState<{ title: string; stays?: Stays }[]>([]);
  useEffect(() => {
    setSaid([]);
    let shut = false;
    few(
      project?.threads ?? [],
      async ({ id, title }) => {
        const stays = await t.stays(id, "delete").catch(() => undefined);
        if (!shut) setSaid((all) => [...all, { title: title || "New thread", stays }]);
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
  const whose = [...count(threads.length - chats, "thread"), ...count(chats, "side chat")];
  const files = said
    .flatMap(({ title, stays }) => (stays?.files ?? []).map((f) => ({ ...f, under: title })))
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
      wait={!asked}
      more={
        threads.length > 0 && (
          <div className="grid gap-2 text-sm">
            <p>
              Every edit, video and file in them goes too, and may be nowhere else
              {files.length > 0 ? ". Among them:" : "."}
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
            w.close(id);
          }
        }
        return no;
      }}
    >
      Its folder isn't where it was. If you moved it, open it from its new place instead.{" "}
      {threads.length > 0
        ? `Removing it deletes its ${whose.join(" and ")} and their conversations for good.`
        : "It has no threads, so nothing else is deleted."}
    </Confirm>
  );
}
