/** What the user is told when something they asked for can't be done. */

const GIT_WORDS = /\b(git|commit|branch|merge|sha|worktree|repository)\b/i;

/**
 * An error as a sentence the user can act on. A `Refuse` was written for them, so it's said whole,
 * whatever name it quotes (#958). Anything else is never in version-control words, and what the
 * system or the database said, which can hold a path, isn't shown: the caller logs it.
 */
export function sentence(error: unknown): string {
  if (error instanceof Refuse) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  // Only their errors have a code. A program that isn't there has one too, and git is said below.
  if (
    typeof (error as { code?: unknown } | null)?.code === "string" &&
    !message.startsWith("Executable not found")
  ) {
    return "Something went wrong on this computer, so that wasn't done. Check the disk isn't full, then try again.";
  }
  if (/inside another repository/.test(message)) {
    return "That folder is already kept by another versioning tool, so it can't be a project. Pick a folder outside it.";
  }
  if (GIT_WORDS.test(message)) {
    return "mockingbird couldn't keep versions there. Run `mockingbird doctor` to see what's missing.";
  }
  return message;
}

/** Why a turn failed, as the agent put it, unless it put it in version-control words. */
export const agentError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return GIT_WORDS.test(message)
    ? "The agent ran into a problem it didn't explain in plain words. Send your message again, or ask it what went wrong."
    : message;
};

/** A request the user can fix, with the sentence that says how. */
export class Refuse extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
