/** `mockingbird color-notes`: the notes in a terminal, where the user types them and is asked nothing. */
import { mockingbirdHome } from "../../runtime.ts";
import { addNote, listNotes, removeNote } from "./notes.ts";

const USAGE = `Usage: mockingbird color-notes [list | add <words> | remove <number>]

What you've told an agent about colour, and grades you liked. Agents read
them when they grade any of your videos.

  mockingbird color-notes                                     list every note
  mockingbird color-notes add "My phone goes blue indoors"    keep a fact
  mockingbird color-notes remove 3                            forget one`;

export async function main(args: string[], home = mockingbirdHome()): Promise<number> {
  const [command = "list", ...rest] = args;
  const value = rest.join(" ").trim();
  if (command === "-h" || command === "--help") {
    console.log(USAGE);
    return 0;
  }
  const run =
    command === "list" && !value
      ? listNotes
      : command === "add" && value
        ? (home: string) => addNote(value, home)
        : command === "remove" && /^\d+$/.test(value)
          ? (home: string) => removeNote(value, home)
          : undefined;
  if (!run) {
    console.error(`error: unknown \`mockingbird color-notes ${args.join(" ")}\`\n\n${USAGE}`);
    return 2;
  }
  // What it refuses is an error the command line prints, with exit code 1.
  console.log(run(home));
  return 0;
}
