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

/** What git says in `dir`, without holding the server; "" when it fails or there's no git. */
async function ask(dir: string, args: string[]): Promise<string> {
  try {
    const p = Bun.spawn(["git", "-C", dir, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(p.stdout).text();
    return (await p.exited) === 0 ? out : "";
  } catch {
    return "";
  }
}

const HEAD = ["rev-parse", "-q", "--verify", "HEAD"];
const STATUS = ["status", "--porcelain"];

/** `limit` is how many versions are listed. */
export function histories(limit: number) {
  // ponytail: a deleted thread's entry stays until the server stops; a few hundred bytes each.
  const kept = new Map<string, { key: string; value: History }>();
  return async (id: string, dir: string, project?: string): Promise<History> => {
    // Everything the answer is made from: both folders' latest version and unsaved work.
    const state = await Promise.all([
      ask(dir, HEAD),
      ask(dir, STATUS),
      project ? ask(project, HEAD) : "",
      project ? ask(project, STATUS) : "",
    ]);
    const key = JSON.stringify([dir, project, ...state]);
    const was = kept.get(id);
    if (was?.key === key) return was.value;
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
    kept.set(id, { key, value });
    return value;
  };
}
