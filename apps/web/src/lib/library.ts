import type { Imported, LibraryKind } from "@mockingbird/wire";

/** The library's groups of files, in the order the page shows them, each with what an empty one says. */
export const GROUPS: Record<LibraryKind, { title: string; empty: string }> = {
  footage: { title: "Footage", empty: "Video you shot or recorded goes here." },
  pictures: {
    title: "Pictures",
    empty: "Photos, logos and drawings to show in a video go here.",
  },
  music: { title: "Music", empty: "Songs and sounds to play under a video go here." },
  fonts: { title: "Fonts", empty: "Fonts you want kept with this project go here." },
};

const UNITS = ["KB", "MB", "GB", "TB"];

/** A file's size as a person reads it: "840 KB", "1.2 GB". */
export function size(bytes: number): string {
  let n = Math.max(bytes, 1000) / 1000;
  let unit = 0;
  for (; Math.round(n) >= 1000 && unit < UNITS.length - 1; unit++) n /= 1000;
  return `${n < 10 && unit > 0 ? n.toFixed(1) : Math.round(n)} ${UNITS[unit]}`;
}

/**
 * What to tell the user about files that were brought in: a sentence for
 * each one that couldn't come in, and one for each the library already had.
 * A file that simply came in needs no sentence, since it's on the page.
 */
export function outcome(results: Imported[]): { refused: string[]; already: string[] } {
  const refused: string[] = [];
  const already: string[] = [];
  for (const r of results) {
    if ("error" in r) refused.push(r.error);
    else if (r.already) already.push(`${r.name} was already in the library.`);
  }
  return { refused, already };
}
