import { basename, dirname, extname } from "node:path";
import {
  apply,
  hasGraphics,
  load,
  lookBy,
  needsYes,
  type Project,
  type ProjectLook,
  saveYes,
} from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import { portableLook, threadOf } from "./thread.ts";

/** Asks the user, through their app and not the agent, a yes-or-no question. */
export type Ask = (question: string, look?: string) => Promise<"accept" | "decline" | "cancel">;

type SetLook = { op: "set"; look: ProjectLook | null };

/** A project-wide set with a look in it. */
const setsLook = (o: unknown): o is SetLook => {
  const op = o as { op?: unknown; id?: unknown; look?: unknown } | null;
  return op?.op === "set" && op.id === undefined && op.look !== undefined;
};

const settled = (l?: ProjectLook) => !!(l?.approved || l?.skipped);

/** The same look, approved or skipped the same way, whoever settled it. */
const same = (a?: ProjectLook, b?: ProjectLook) =>
  a?.file === b?.file &&
  a?.mood === b?.mood &&
  !!a?.approved === !!b?.approved &&
  !!a?.skipped === !!b?.skipped;

/** The question for a project's graphics when it isn't about one look (#964). */
const seen = (file: string) => {
  const stem = basename(file, extname(file));
  return `Use the titles and graphics you've seen in "${stem === "project" ? basename(dirname(file)) : stem}"?`;
};

/**
 * The question in a conversation of the workspace, whose user never needs to know where a file
 * is (#405): the look by its mood and the video by its name, no path. Only the words change.
 */
function plainly(file: string, look: ProjectLook): string {
  const video = `the video "${basename(dirname(file))}"`;
  if (look.skipped)
    return `Go without a look for ${video}? Its titles and graphics won't be drawn in a look made for it.`;
  const mood = look.mood
    ? `the ${look.mood.charAt(0).toUpperCase()}${look.mood.slice(1)} look`
    : "this look";
  return `Use ${mood} for ${video}? Every title and graphic is drawn in it. Say yes only if you've seen its look board and want it.`;
}

/** Who settles `look` for the project in `file`: the user if they accept, else the edit, or the `final` render, fails. */
async function askUser(
  file: string,
  look: ProjectLook,
  ask?: Ask,
  final = false,
): Promise<"user" | "agent"> {
  if (!ask || process.env.MOCKINGBIRD_LOOK_CONFIRM === "off") return "agent";
  const question =
    final || (!look.file && !look.skipped)
      ? seen(file)
      : threadOf()
        ? plainly(file, look)
        : look.skipped
          ? `Your AI assistant asked mockingbird to skip the look for ${file}: its titles and graphics won't be drawn in a look made for this video. Skip the look?`
          : `Your AI assistant asked mockingbird to mark the look ${look.file}${look.mood ? ` (${look.mood})` : ""} as approved for ${file}. Every title and graphic is drawn in it. Approve it only if you've seen its look board and want it.`;
  // The look's file stem only tells the page which board to show beside the question.
  const stem = !look.skipped && look.file ? basename(look.file, extname(look.file)) : undefined;
  const answer = await ask(question, stem);
  if (answer === "accept") return "user";
  const [what, nothing, again] = final
    ? ["titles and graphics", "nothing was rendered", "render"]
    : ["look", "nothing in this edit was saved", "send the edit"];
  throw new Error(
    answer === "decline"
      ? `The user said no to the ${what} in mockingbird's question, so ${nothing}. Ask them what should change.`
      : `The user's app cancelled mockingbird's question about the ${what}, so ${nothing}. Ask the user in the chat, and ${again} again once they say yes. If it's cancelled again, their app can't show the question (a non-interactive run cancels every one): stop sending it, and tell them they can turn the question off by setting MOCKINGBIRD_LOOK_CONFIRM=off in mockingbird's server environment.`,
  );
}

/**
 * `ops` with who settled the look written into each set of it (#321). A
 * batch that newly approves or skips the look asks the user through `ask`
 * first and fails unless they accept; with no way to ask, or
 * MOCKINGBIRD_LOOK_CONFIRM=off, it's the agent's word. A `by` the agent sent
 * is never kept: the engine writes it. The user's yes to the project's graphics
 * outlives a new look, unless the edit takes it back (#964).
 */
export async function confirmLook(file: string, ops: unknown[], ask?: Ask): Promise<unknown[]> {
  if (!ops.some(setsLook)) return ops;
  // ponytail: a look edit saved while the user is asked isn't seen here, as with any unlocked edit.
  const { project } = load(file);
  // The look the batch ends with; a bad one fails here, before anyone is asked.
  const next = apply(project, ops.filter(setsLook)).project.look;
  let by: ProjectLook["by"];
  // The same look the user already confirmed asks nothing; one on the agent's
  // word is asked about again, so it can be confirmed once the app can ask.
  if (settled(next)) {
    // By its whole path or from the project file, it's one look (#865).
    const [was, now] = [project.look, next].map((l) => l && portableLook(file, l));
    const kept = same(was, now) && project.look?.by === "user";
    by = kept ? "user" : await askUser(file, next as ProjectLook, ask);
  } else if (project.look?.by === "user") {
    const { skipped } = project.look;
    const back = ops.some(
      (o) =>
        setsLook(o) &&
        (!o.look || o.look.approved === false || (skipped && o.look.skipped === false)),
    );
    if (!back) by = "user";
  }
  return ops.map((o) => (setsLook(o) && o.look ? { ...o, look: { ...o.look, by } } : o));
}

/**
 * A final render's own check (#964): a project with graphics needs the user's yes, once. It's
 * asked for here if their app can show the question. If it can't, a look settled on the
 * agent's word renders with a note that says so (#321), and one nobody settled is refused.
 */
export async function finalYes(
  project: Project,
  file: string,
  ask?: Ask,
): Promise<string | undefined> {
  const { look } = project;
  if (!hasGraphics(project) || look?.by === "user") return;
  if ((await askUser(file, { ...look, approved: true }, ask, true)) === "user") {
    // Read again: the project can have changed, or gone, while the user was asked.
    if (saveYes(file)) saveVersion(dirname(file));
    return;
  }
  if (needsYes(project)) {
    throw new Error(
      "This project has titles or graphics: its final render needs the user's own yes.",
    );
  }
  if (look) return `Look ${look.skipped ? "skipped" : "approved"} ${lookBy(look)}.`;
}
