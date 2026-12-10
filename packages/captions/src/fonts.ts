import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PageFont } from "@mockingbird/motion";

/** The families a caption can be set in: each one `models pull chrome` downloads (#276). */
export const CAPTION_FONTS = [
  "Inter",
  "Montserrat",
  "Anton",
  "Archivo Black",
  "Bebas Neue",
  "Oswald",
  "Bangers",
  "Space Grotesk",
  "Playfair Display",
  "Charis SIL",
] as const;

/** A font file in a project's library, and the name it's asked for by: its file's, without the extension. */
export type LibraryFont = { name: string; file: string };

/**
 * The font files in the library of the project that `file`, a project file,
 * belongs to (#396): the nearest `assets/fonts` in its folder or the two
 * above. That's where `videos/<name>/project.json` finds it, in the project
 * folder and in a thread's copy, whose `assets` is a link to the project's.
 * Nothing but the file's place is asked, so it works with no workspace.
 */
export function libraryFonts(file: string): LibraryFont[] {
  let dir = dirname(file);
  // ponytail: three folders at most, so a project file on its own never takes a stranger's assets/fonts from far above. Look further if videos ever nest deeper.
  for (let up = 0; up < 3; up++, dir = dirname(dir)) {
    const fonts = join(dir, "assets", "fonts");
    try {
      return readdirSync(fonts)
        .filter((f) => /\.(ttf|otf|woff2?)$/i.test(f))
        .sort()
        .map((f) => ({ name: f.replace(/\.[^.]+$/, ""), file: join(fonts, f) }));
    } catch {
      // No library here (or it can't be read): the folder above may have one.
    }
  }
  return [];
}

/**
 * The font `name` asks for, whatever its case: a pinned family, or a file in
 * `library` by its name with or without the extension. A pinned family wins
 * over a library file of the same name, so what's already set in Inter draws
 * as it did when an `Inter.ttf` is added. A library font's family is its
 * whole file name, which no pinned family and no other file shares.
 */
export function findFont(
  name: string,
  library: LibraryFont[] = [],
): { family: string; file?: string } | undefined {
  const asked = name.trim().toLowerCase();
  const pinned = CAPTION_FONTS.find((f) => f.toLowerCase() === asked);
  if (pinned) return { family: pinned };
  const own =
    library.find((f) => f.name.toLowerCase() === asked) ??
    library.find((f) => basename(f.file).toLowerCase() === asked);
  // Quotes would end the family's name in the page's CSS.
  return own && { family: basename(own.file).replace(/["\\]/g, "_"), file: own.file };
}

/** The fonts there are to choose from, for an error: the pinned ones, then the library's first twenty. */
export function fontChoices(library: LibraryFont[] = []): string {
  const names = [...new Set(library.map((f) => f.name))];
  const more = names.length > 20 ? ` and ${names.length - 20} more` : "";
  const own = names.length
    ? `, and from the project's assets/fonts ${names.slice(0, 20).join(", ")}${more}`
    : "";
  return `${CAPTION_FONTS.join(", ")}${own}`;
}

/** A library font as the page loads it: from its file, only when text is set in it. */
export const libraryFace = (family: string, file: string): PageFont => ({
  family,
  url: pathToFileURL(file).href,
  weight: "1 1000",
  style: "normal",
});
