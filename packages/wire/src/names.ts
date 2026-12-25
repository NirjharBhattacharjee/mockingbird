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
  return `${listed(names, "file")} can't be found.`;
}

/** Which of the LUTs a grade names aren't in the library (#1191), by name, as `goneSaid` has files. */
export function lutsGoneSaid(names: string[]): string {
  const quoted = [...new Set(names)].map((n) => `"${n}"`);
  const many = quoted.length > 1;
  return `The LUT${many ? "s" : ""} ${listed(quoted, "LUT")} ${many ? "aren't" : "isn't"} in your library.`;
}

function listed(names: string[], what: string): string {
  const [a = "", b, ...more] = new Set(names);
  const rest = `${more.length} more ${what}${more.length === 1 ? "" : "s"}`;
  return more.length ? `${a}, ${b} and ${rest}` : b ? `${a} and ${b}` : a;
}

/**
 * Why a preview, or the `full` video, couldn't be made when files it uses can't be found (#909),
 * or with every file there, when `luts` its grades name aren't in the library (#1191).
 */
export function unmadeSaid(names: string[], full = false, luts: string[] = []): string {
  const what = `${full ? "The full video" : "The preview"} couldn't be made.`;
  const many = new Set(names.length ? names : luts).size > 1;
  const it = many ? "them" : "it";
  return names.length
    ? `${what} ${goneSaid(names)} Put ${many ? "them back where they were" : "it back where it was"}, then try again.`
    : `${what} ${lutsGoneSaid(luts)} Ask the agent to import ${it} again, or change the grade, then try again.`;
}
