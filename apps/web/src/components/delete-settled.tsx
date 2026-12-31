import type { Thread } from "@mockingbird/wire";
import { useEffect, useState } from "react";
import { dropAgentGrades } from "@/lib/agent-grades";
import { useWorkspace } from "@/lib/context";
import { few } from "@/lib/few";
import { dropGrades } from "@/lib/grade-draft";
import { DOWN, EXPIRED } from "@/lib/transport";
import { Confirm, failed } from "./confirm";
import { SETTLED } from "./settled";

/** What the server said of each thread: safe to delete with the rest, holding something, or not to be told. */
type Said = Map<string, "safe" | "holds" | "unsure">;

/** What's said of the ones that stay, after the question. */
function staysSaid(all: number, holds: number, unsure: number): string {
  if (!holds) return "";
  const who = all === holds ? (holds === 1 ? "It" : `All ${holds}`) : `${holds} more`;
  const verb = holds === 1 ? "holds" : "hold";
  const how = unsure ? ", or couldn't be checked" : "";
  const each = holds === 1 ? "Delete that one by itself." : "Delete those one at a time.";
  return `${who} ${verb} videos, edits or files that aren't in the project${how}. ${each}`;
}

/** What's said once it's done, when some are still there: which, and why if it's only one. */
function leftSaid(left: { title: string; why: string }[]): string {
  const names = left.slice(0, 3).map(({ title }) => `"${title}"`);
  if (left.length > 3) names.push(`${left.length - 3} more`);
  const which = new Intl.ListFormat("en").format(names);
  const [one] = left;
  return left.length > 1
    ? `${which} weren't deleted. Try them one at a time.`
    : `${which} wasn't deleted. ${one?.why}`;
}

/**
 * Deletes the settled `threads` that have nothing to lose, after one question that counts them and
 * the rest (#1362). The server says which, as it's asked and again as each one goes. Undefined
 * while it's shut.
 */
export function DeleteSettled({ threads, onClose }: { threads?: Thread[]; onClose: () => void }) {
  const w = useWorkspace();
  const { t } = w;
  const up = w.link === "up";
  const [said, setSaid] = useState<Said>(new Map());
  const [deleting, setDeleting] = useState<number>();
  useEffect(() => {
    setSaid(new Map());
    setDeleting(undefined);
    if (!up) return; // asked from the start once mockingbird can be reached again
    let shut = false;
    few(
      threads ?? [],
      async ({ id }) => {
        const s = await t.stays(id, "delete").catch(() => undefined);
        const is = s?.safe ? "safe" : !s || s.unsure ? "unsure" : "holds";
        if (!shut) setSaid((all) => new Map(all).set(id, is));
      },
      () => shut,
      1, // the server looks at one at a time, so more would only keep everything else waiting
    );
    return () => {
      shut = true;
    };
  }, [t, threads, up]);

  const all = threads ?? [];
  const asked = said.size >= all.length;
  const safe = all.filter((x) => said.get(x.id) === "safe");
  const unsure = all.filter((x) => said.get(x.id) === "unsure").length;
  const stay = staysSaid(all.length, all.length - safe.length, unsure);
  const one = safe.length === 1;
  const none = asked && !safe.length;

  const remove = async () => {
    const left: { title: string; why: string }[] = [];
    let [done, stopped]: [number, string?] = [0];
    for (const [n, { id, title }] of safe.entries()) {
      setDeleting(n);
      const why = await failed(() => t.deleteThread(id, true));
      // It can't be reached, or no longer takes this page's word: nor would it for the rest.
      if (why === DOWN || why === EXPIRED) {
        stopped = why;
        break;
      }
      if (why) {
        left.push({ title: title || "New thread", why });
        continue;
      }
      done++;
      dropGrades(id);
      dropAgentGrades(id);
      w.close(id);
    }
    if (done === safe.length) return;
    const how = one ? "" : `Deleted ${done} of ${safe.length} threads. `;
    w.say(how + (stopped ?? leftSaid(left)));
    return undefined;
  };

  const going = deleting !== undefined;
  const count = going ? `${deleting} of ${safe.length}` : `${said.size} of ${all.length}`;
  const title = none
    ? "None of these can be deleted together"
    : `Delete ${asked ? `${safe.length} ` : ""}settled thread${asked && one ? "" : "s"}?`;
  return (
    <Confirm
      open={!!threads}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      action={none ? undefined : "Delete"}
      danger
      next={SETTLED}
      wait={!asked}
      more={
        // Its line is there from the start, so the dialog keeps its size as the answers come in.
        (!asked || going) && (
          <p className="text-sm text-muted-foreground tabular-nums">
            {going ? "Deleting" : "Checking what they hold"}: {count}
          </p>
        )
      }
      onConfirm={remove}
    >
      <span aria-live="polite">
        {!asked && "Only those with nothing to lose are deleted."}
        {/* The title counts them only now, and nothing else tells someone who can't see it. */}
        {asked && <span className="sr-only">{title} </span>}
        {asked &&
          [
            safe.length > 0 &&
              `${one ? "Its conversation" : "Their conversations"}, versions and previews go for good.`,
            stay,
          ]
            .filter(Boolean)
            .join(" ")}
      </span>
    </Confirm>
  );
}
