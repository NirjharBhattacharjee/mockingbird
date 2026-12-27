import type { Stays } from "@mockingbird/wire";
import { type ReactNode, useEffect, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { size } from "@/lib/library";

/**
 * What a dialog says of the files that keeping or deleting `thread` wouldn't bring to the project
 * (#1070, #1095), asked for each time it opens (`thread` is undefined while it's shut). `asked` is
 * false until the answer is in, and the dialog's button waits for it.
 */
export function useStaying(
  thread: string | undefined,
  what: "keep" | "delete",
): { asked: boolean; list: ReactNode } {
  const { t } = useWorkspace();
  const [said, setSaid] = useState<Stays | string>();
  useEffect(() => {
    setSaid(undefined);
    if (!thread) return;
    let shut = false;
    t.stays(thread, what).then(
      (s) => !shut && setSaid(s),
      (e) => !shut && setSaid(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      shut = true;
    };
  }, [t, thread, what]);
  if (said === undefined) {
    const checking = <p className="text-sm text-muted-foreground">Checking this thread's files…</p>;
    return { asked: false, list: thread && checking };
  }
  if (typeof said === "string") {
    return {
      asked: true,
      list: (
        <p role="alert" className="text-sm text-destructive">
          mockingbird couldn't check for files that exist only in this thread. {said}
        </p>
      ),
    };
  }
  const left = said.left?.length ? (
    <p className="text-sm">
      Left out of the project, and deleted with this thread:{" "}
      {new Intl.ListFormat("en").format(said.left)}.
    </p>
  ) : undefined;
  if (!said.files.length) return { asked: true, list: left };
  const files = (
    <section aria-label="Files that stay in this thread" className="grid gap-2 text-sm">
      <p>
        {what === "keep"
          ? "These files stay in this thread. Keeping doesn't copy them to the project, and deleting the thread later deletes them:"
          : "These files are only in this thread, and are deleted with it:"}
      </p>
      <ul className="grid gap-1.5 rounded-lg border bg-secondary px-3 py-2.5">
        {said.files.map((f) => (
          <li key={f.name}>
            <span className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 break-words">{f.name}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{size(f.bytes)}</span>
            </span>
            {f.page && (
              <span className="block break-words text-xs text-muted-foreground">
                {f.page} needs it to be drawn again
              </span>
            )}
          </li>
        ))}
        {said.more && <li className="text-muted-foreground">and {said.more} more</li>}
      </ul>
    </section>
  );
  return {
    asked: true,
    list: (
      <>
        {left}
        {files}
      </>
    ),
  };
}
