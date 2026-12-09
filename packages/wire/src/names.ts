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
