import {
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
 * is kept until one of those does. Asking whether one did is one git run for
 * each folder, about 15 ms in all. It's made in the same turn of the server
 * as the rest of the answer, so a version saved here is never half in it.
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
 * The latest version in `dir` and its unsaved work, as git says them in one run; nothing when
 * it can't. The run takes no lock, so it never stops a version the agent's engine is saving.
 */
export function state(dir: string): string | undefined {
  const r = Bun.spawnSync(
    ["git", "--no-optional-locks", "-C", dir, "status", "--porcelain=v2", "--branch"],
    { stdin: "ignore", stderr: "ignore" },
  );
  const out = r.stdout.toString();
  return r.exitCode === 0 && out.includes("# branch.oid ") ? out : undefined;
}

/** `limit` is how many versions are listed. */
export function histories(limit: number, said = state) {
  // ponytail: a deleted thread's entry stays until the server stops; a few hundred bytes each.
  const kept = new Map<string, { key: string; value: History }>();
  return (id: string, dir: string, project?: string): History => {
    // Everything the answer is made from: both folders' latest version and unsaved work.
    // What git couldn't say is no state to keep an answer under, so none is kept then.
    let mine: string | undefined;
    const now = () => {
      const all = [said(dir), project ? said(project) : ""];
      mine = all[0];
      return all.includes(undefined) ? undefined : JSON.stringify([dir, project, ...all]);
    };
    const key = now();
    // Unsaved work as that run said it: any line that isn't one of its `#` headers.
    const told = /^[^#\n]/m.test(mine ?? "");
    const was = kept.get(id);
    if (key && was?.key === key) return was.value;
    const dirty = unsaved(dir);
    let k: Keeping = { canKeep: false, current: false };
    let here: string | undefined;
    try {
      k = keeping(dir, dirty);
      here = inVideo(dir);
    } catch {
      // Without a project to compare with there's nothing to keep.
    }
    const value = { list: versions(dir, limit), dirty, keeping: k, ...(here && { inVideo: here }) };
    // Kept only if git says the same again and the unsaved work read in between agrees with
    // it: then the agent's own engine changed nothing while the answer was read, and it's of
    // the state it's kept under.
    if (key && dirty === told && now() === key) kept.set(id, { key, value });
    return value;
  };
}
