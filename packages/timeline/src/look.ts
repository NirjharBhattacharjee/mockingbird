import { bool, clean, fail, maybe, obj, str } from "./read.ts";
import type { Project, ProjectLook } from "./types.ts";

const LOOK = ["file", "mood", "approved", "skipped", "by"];

export function look(v: unknown, what: string): ProjectLook {
  const o = obj(v, what, LOOK);
  return clean({
    // None when the user skipped it (#264), or said yes to a draft and not to a look (#964).
    file: maybe(o.file, (f) => str(f, `${what}.file`)),
    mood: maybe(o.mood, (m) => str(m, `${what}.mood`)),
    approved: maybe(o.approved, (b) => bool(b, `${what}.approved`)),
    skipped: maybe(o.skipped, (b) => bool(b, `${what}.skipped`)),
    by: maybe(o.by, (b) =>
      b === "user" || b === "agent" ? b : fail(`${what}.by must be "user" or "agent"`),
    ),
  });
}

/** Who settled a look, as the outline and render say it (#321). */
export const lookBy = (l: ProjectLook): string =>
  l.by === "user" ? "by the user" : "on the agent's word, not confirmed by the user";

/**
 * Whether a final render of `p` still needs the user's yes (#964): it has graphics (texts or
 * HTML overlays), and nobody has settled its look. One yes holds for the project: `by: "user"`
 * stays when the agent changes the look after it, or adds a graphic. Drafts never need one.
 */
export const needsYes = (p: Project): boolean =>
  hasGraphics(p) && !p.look?.approved && !p.look?.skipped && p.look?.by !== "user";

export const hasGraphics = (p: Project): boolean =>
  p.texts.length > 0 || p.inserts.some((i) => /\.html?$/i.test(i.path));

/** The ops that save the user's yes to `p`'s graphics, for this final and every later one; none if it has it. */
export const sayYes = ({ look, ...p }: Project): { op: "set"; look: ProjectLook }[] => {
  if (!hasGraphics(p) || look?.by === "user") return [];
  const settled = look?.approved || look?.skipped;
  return [{ op: "set", look: { ...look, ...(!settled && { approved: true }), by: "user" } }];
};
