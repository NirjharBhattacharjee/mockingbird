/** Characters a file system refuses in a folder's name. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters can't be in a file name.
const REFUSED = /[/\\:*?"<>|\u0000-\u001f]+/g;

/**
 * A new project's name as its folder's: what the user typed, without what a
 * file system refuses. The server names the folder with it, and the page
 * shows it before the project is made, so nothing is taken out unsaid (#412).
 */
export const folderName = (name: string) =>
  name
    .replace(REFUSED, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");

/** Which files can't be found (#909), by name: one or two named, any more counted, so it stays one short line. */
export function goneSaid(names: string[]): string {
  const [a, b, ...more] = new Set(names);
  const files = more.length === 1 ? "1 more file" : `${more.length} more files`;
  const all = more.length ? `${a}, ${b} and ${files}` : b ? `${a} and ${b}` : a;
  return `${all} can't be found.`;
}

/** Why a preview, or the `full` video, couldn't be made when files it uses can't be found (#909). */
export function unmadeSaid(names: string[], full = false): string {
  const many = new Set(names).size > 1;
  const what = full ? "The full video" : "The preview";
  return `${what} couldn't be made. ${goneSaid(names)} Put ${many ? "them back where they were" : "it back where it was"}, then try again.`;
}
