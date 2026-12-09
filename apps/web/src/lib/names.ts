import { folderName } from "@mockingbird/wire";

/** What a new project will be called, said before it's made, if the name typed can't be its folder's as it is (#412). */
export function nameHint(typed: string): string | undefined {
  const name = folderName(typed);
  if (!name || name === typed) return undefined;
  const why = /[/\\:*?"<>|]|^\.|\.$/.test(typed.trim())
    ? ` A folder's name can't have / \\ : * ? " < > or |, or start or end with a dot.`
    : "";
  return `It will be called ${name}.${why}`;
}
