import { basename } from "node:path";
import type { WorkspaceThread } from "@mockingbird/store";
import type { Project } from "@mockingbird/timeline";
import type { Change } from "@mockingbird/timeline/changes";
import type { Changed } from "@mockingbird/wire";
import { newer } from "./composed.ts";
import { changed, gradeOf } from "./grade.ts";
import { videoName } from "./projects.ts";
import { stillOf } from "./timeline-view.ts";

/** Changes as the page shows them: in words, with their pictures and their mark. */

type Clip = Project["clips"][number];
type Effect = NonNullable<Change["grade"]>["before"];

/** A change's mark on the page: what it adds or takes away, or else changes (#666). */
const KIND: Record<string, Changed["kind"]> = {
  added: "added",
  "turned on": "added",
  removed: "removed",
  "turned off": "removed",
};

/** The video whose project file is `file`, from the thread's folder. */
function nameOf(file: string): string {
  const [top, name, f, ...rest] = file.split("/");
  return top === "videos" && f && !rest.length ? videoName(f, name) : videoName(basename(file));
}

/**
 * Changes with the stills of each before and after that the thread's folder has. With
 * `several` videos in the thread, each sentence says which it's in (#568).
 */
export const pictured = (
  t: WorkspaceThread,
  c: Change[],
  several = false,
  pair: { id: string; time?: number }[] = [],
): Changed[] =>
  c.map((x) => {
    // The same frame twice is a layout change (#425): a text, an overlay's box, a clip's
    // framing. Its pictures are that moment of the composed video at each side's version
    // (#608), but for a sound's. A fixed word's frame is shown, and a graded clip's through
    // each grade (#568).
    const same =
      x.what?.noun !== "word" &&
      !x.grade &&
      x.before?.path === x.after?.path &&
      x.before?.t === x.after?.t;
    const composed = (s: Change["before"], v?: string) =>
      x.what?.noun !== "sound" && s?.at !== undefined && v && v !== "root" && x.file
        ? `/api/threads/${encodeURIComponent(t.id)}/frame?v=${v}&file=${encodeURIComponent(x.file)}&at=${s.at}&w=480`
        : undefined;
    // A shot's path is from the thread's top folder; one without a file here gets no address.
    const shot = (s: Change["before"], grade?: Effect, v?: string) => {
      if (same) return composed(s, v);
      const url = s ? stillOf(t, t.dir, s.path, s.t) : undefined;
      const g = grade && gradeOf({ effects: [grade] } as Clip);
      return url && g ? `${url}&grade=${encodeURIComponent(JSON.stringify(changed(g)))}` : url;
    };
    const before = shot(x.before, x.grade?.before, pair[0]?.id);
    const after = shot(x.after, x.grade?.after, pair[1]?.id);
    return {
      before,
      after,
      text: several && x.file ? `In ${nameOf(x.file)}: ${x.text}` : x.text,
      kind: KIND[x.what?.verb ?? x.status ?? ""] ?? "changed",
      footageChanged: newer(t.dir, x, [before, after], pair) || undefined,
    };
  });
