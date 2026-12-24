import { Told } from "@mockingbird/versions";

/** What the user is told when something they asked for can't be done. */

const GIT_WORDS = /\b(git|commit|branch|merge|sha|worktree|repository)\b/i;

/**
 * An error as a sentence the user can act on. Only what was written for them is said as it is: a
 * `Refuse`, whatever name it quotes, and the versions package's `Told` (#958). Anything else can
 * hold a path, a program's output or version-control words, so it goes to the log, and the user
 * gets a sentence that holds none of it.
 */
export function sentence(error: unknown): string {
  if (error instanceof Refuse) return error.message;
  const { stack, cause } = error instanceof Error ? error : { stack: String(error), cause: "" };
  console.error(`mockingbird: ${stack}${cause ? `\ncaused by: ${cause}` : ""}`);
  if (error instanceof Told) return error.message;
  // An address that can't be decoded: `decodeURIComponent` says only "URI error".
  if (error instanceof URIError) return "There's nothing at that address.";
  const message = error instanceof Error ? error.message : String(error);
  if (/inside another repository/.test(message)) {
    return "That folder is already kept by another versioning tool, so it can't be a project. Pick a folder outside it.";
  }
  if (/^Executable not found.*"git"|^git isn't installed/.test(message)) {
    return "mockingbird couldn't keep versions there. Run `mockingbird doctor` to see what's missing.";
  }
  return "Something went wrong on this computer, so that wasn't done. Check that the disk isn't full and that mockingbird is allowed to write there, then try again.";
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
