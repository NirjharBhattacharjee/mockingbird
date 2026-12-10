import type { Bar } from "@mockingbird/wire";

/**
 * The fake interview's texts, and the fonts they can be set in (#461): the
 * pinned families, then the fake library's two font files by name.
 */

/** The pinned families, which every project has. */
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

/** The fonts of the fake project with a library: the pinned, then its two font files. */
export const FONTS = [...PINNED, "Inter-Bold", "PlayfairDisplay-Italic"];

/** A text, timed from `origin`, the start of the clip it's tied to. */
const text = (id: string, origin: number, from: number, to: number, words: string, more = {}) => ({
  id,
  start: origin + from,
  length: to - from,
  label: words,
  origin,
  from,
  to,
  text: words,
  ...more,
});

/** A title on the podcast, whose project has no fonts in its library (#463). */
export const title = (): Bar => text("x1", 0, 2, 8, "Episode 12", { y: 0.3 });

export const texts = (): Bar[] => [
  text("x1", 0, 1, 6, "Ana Duarte, designer", { y: 0.25 }),
  text("x2", 43, 1, 7, "Lisbon, 2019", { y: 0.8 }),
  // Placed left of the middle, larger than the captions and in a library font.
  text("x3", 51, 19, 24, "Twelve years on", {
    y: 0.15,
    x: 0.3,
    size: 1.6,
    font: "PlayfairDisplay-Italic",
  }),
];
