import {
  gitWrites,
  inVideo,
  type Keeping,
  keeping,
  unsaved,
  type Version,
  versions,
} from "@mockingbird/versions";

/**
 * A thread's versions and what keeping it would do, for the page's video
 * side. Reading them takes about a dozen git runs, one after another, with
 * the whole server waiting: 100 ms each time any page asked, and every page
 * asks whenever anything changes anywhere (#559). They only change when the
 * thread or its project saves a version or has unsaved work, so the answer
 * is kept until one of those does, and asking whether one did doesn't hold
 * the server.
 */
export type History = {
  list: Version[];
  /** The thread holds changes no version has. */
  dirty: boolean;
  keeping: Keeping;
  /** The thread's version that the project's video is now, if one is. */
  inVideo?: string;
};

/**
 * The latest version in `dir` and its unsaved work, without holding the server; nothing when git
 * can't say. One run for both, and it takes no lock: a version saved meanwhile isn't stopped by it.
 */
async function ask(dir: string): Promise<string | undefined> {
  try {
    const p = Bun.spawn(
      ["git", "--no-optional-locks", "-C", dir, "status", "--porcelain=v2", "--branch"],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    const out = await new Response(p.stdout).text();
    return (await p.exited) === 0 && out.includes("# branch.oid ") ? out : undefined;
  } catch {
    return;
  }
}

/** `limit` is how many versions are listed. */
export function histories(limit: number, state = ask) {
  // ponytail: a deleted thread's entry stays until the server stops; a few hundred bytes each.
  const kept = new Map<string, { key: string; value: History }>();
  return async (id: string, dir: string, project?: string): Promise<History> => {
    // Everything the answer is made from: both folders' latest version and unsaved work.
    const said = async () => {
      const wrote = gitWrites();
      const now = await Promise.all([state(dir), project ? state(project) : ""]);
      // What git couldn't say is no state to keep an answer under. Nor is what it said
      // while a version was saved here: it may have been asked before the save.
      const told = !now.includes(undefined) && gitWrites() === wrote;
      return told ? JSON.stringify([dir, project, ...now]) : undefined;
    };
    for (;;) {
      const key = await said();
      const was = kept.get(id);
      if (key && was?.key === key) return was.value;
      const wrote = gitWrites();
      const dirty = unsaved(dir);
      let k: Keeping = { canKeep: false, current: false };
      let here: string | undefined;
      try {
        k = keeping(dir, dirty);
        here = inVideo(dir);
      } catch {
        // Without a project to compare with there's nothing to keep.
      }
      const list = versions(dir, limit);
      const value = { list, dirty, keeping: k, ...(here && { inVideo: here }) };
      if (!key) return value;
      // Kept only if git says the same again: then nobody, here or in the agent's own engine,
      // changed anything while the answer was read, and it's of the state it's kept under.
      const after = await said();
      // A version saved here during that wait isn't in the answer: read it again.
      if (gitWrites() !== wrote) continue;
      if (after === key) kept.set(id, { key, value });
      return value;
    }
  };
}
