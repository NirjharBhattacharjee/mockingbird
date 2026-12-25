import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { Told } from "@mockingbird/versions";

/** What the user is told when something they asked for can't be done. */

/** What a folder that can't be opened is told. */
export const UNREADABLE_FOLDER =
  "That folder can't be read. Allow mockingbird to open it, or pick another one.";

export const NO_FFMPEG =
  "ffmpeg is missing from this computer, so that wasn't done. Install it, then run `mockingbird setup` to check it's found.";

/** The codes a Mac and Linux (EACCES) and Windows (EPERM) refuse a read with. */
export const denied = (code?: string) => code === "EACCES" || code === "EPERM";

/** Whether a file sits where `path`, or a folder above it, should be a folder. */
function blocked(path: string): boolean {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return statSync(at, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** The sentence for a system error that has a cause the user can mend, read from its fields. */
function known(error: unknown): string | undefined {
  const { code, path, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (code === "ENOENT" && (path === "ffmpeg" || path === "ffprobe")) {
    return NO_FFMPEG;
  }
  if (denied(code) && (syscall === "scandir" || syscall === "realpath")) return UNREADABLE_FOLDER;
  // A Mac and Windows name this differently (EEXIST, ENOTDIR, ENOENT), so the disk is asked.
  if (syscall === "mkdir" && path && blocked(path)) {
    return "A file is where a folder should be, so that wasn't done. Move or rename that file, or pick another place.";
  }
}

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
  const said = known(error);
  if (said) return said;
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
