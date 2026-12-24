import { realpathSync } from "node:fs";
import { homedir } from "node:os";

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

/**
 * A line `status` or `doctor` prints, with the home folder as `~`, so a pasted
 * report doesn't name the user (#1123). A command in backticks keeps its path:
 * a shell doesn't expand a `~` inside quotes.
 */
export function tilde(line: string, home = homedir(), platform = process.platform): string {
  const windows = platform === "win32";
  // The home folder, and where it leads when it's reached through a link.
  const spellings = [home, real(home)]
    .map((path) => path.replace(/[\\/]+$/, ""))
    // Not `/` or `C:`, which every path starts with.
    .filter((path) => /[\\/]/.test(path));
  if (!spellings.length) return line;
  const any = spellings
    .map((path) => {
      const parts = path.split(windows ? /[\\/]/ : "/").map((part) => RegExp.escape(part));
      return parts.join(windows ? "[\\\\/]" : "/");
    })
    .join("|");
  // A whole path: no other path's text before it (a `file://`, a compiler's
  // `-I` and Windows's `\\?\` aside), and after it a separator, the end or
  // punctuation, so /Users/anna isn't /Users/ann. Windows and a Mac ignore case.
  const found = new RegExp(
    `(?<=^|[^\\p{L}\\p{N}_.\\\\/-]|file:///?|\\s-[A-Za-z]|\\\\\\\\\\?\\\\)(?:${any})(?=[\\\\/]|$|[.\\]>),:;"']+(?:\\s|$))`,
    windows || platform === "darwin" ? "giu" : "gu",
  );
  // A command is between two backticks. glibc's `GLIBC_2.34' opens a quote with
  // one and closes it with an apostrophe, so that one starts no command.
  return line
    .split(/(`(?![\w.]+')[^`]*`)/)
    .map((text, i) => (i % 2 ? text : text.replace(found, "~")))
    .join("");
}
