import type { LibraryItem } from "@mockingbird/wire";

/**
 * The families every project can set a text in: the engine's CAPTION_FONTS,
 * which the page can't import. A test keeps the two the same.
 */
export const PINNED = [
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
];

/**
 * Which of the library's `files` the font `name` is, or -1. A pinned family
 * wins over a file of the same name, whatever its case, as it does in a render.
 */
export function fileOf(name: string, files: LibraryItem[]): number {
  const asked = name.trim().toLowerCase();
  if (PINNED.some((f) => f.toLowerCase() === asked)) return -1;
  return files.findIndex((f) => f.name.replace(/\.[^.]+$/, "") === name);
}
