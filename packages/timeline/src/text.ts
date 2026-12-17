import { resolve } from "node:path";
import { findFont, fontChoices, libraryFonts } from "@mockingbird/captions";
import type { Project } from "./index.ts";

/** The `y` of a text or the captions unless told: a little below the middle, where Shorts and Reels leave room for text. */
export const CAPTIONS_Y = 0.7;

/**
 * Laid over the cut. With `clip`, its times are seconds from that clip's
 * start in the finished video, so it moves with the clip; without, from the
 * start of the video. Its middle sits at (`x`, `y`), 0 to 1 across and down
 * the picture, at the middle across unless told (#396). `size` multiplies a
 * caption's letter size, and `font` names a pinned family or a font file in
 * the project's library; without them it's set as the captions are.
 */
export type Text = {
  id: string;
  text: string;
  clip?: string;
  from: number;
  to: number;
  /** Seconds of its start a trim of its clip's start hid, given back by a trim back out (#569). */
  trimmed?: number;
  y?: number;
  x?: number;
  size?: number;
  font?: string;
};

/** The least and most a text's `size` can be: a quarter of a caption's letters to four times them. */
export const TEXT_SIZE = [0.25, 4] as const;

/** `v` as a font's name. Whether there's such a font is asked when the edit is saved, where the library is known. */
export function fontName(v: unknown, what: string): string {
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(
      `${what} must be a font's name: ${fontChoices()}, or a font file in the project's assets/fonts`,
    );
  }
  return v;
}

/** `n` without trailing zeros, for the outline. */
const short = (n: number) => String(Number(n.toFixed(2)));

/** Where a text sits and how it's set, for the outline: only what was told. */
export const placeOf = (t: Text): string =>
  [
    t.y === undefined ? "" : ` y ${short(t.y)}`,
    t.x === undefined ? "" : ` x ${short(t.x)}`,
    t.size === undefined ? "" : ` size ${short(t.size)}`,
    t.font === undefined ? "" : ` font ${JSON.stringify(t.font)}`,
  ].join("");

/**
 * Refuses a font this edit gives a text or the captions that is neither
 * pinned nor in the library of the project in `file`, saying which there
 * are. Only what the edit changed is asked: a font that has gone missing
 * since stays in the file, and render draws its text in the default.
 */
export function checkFonts(file: string, was: Project, next: Project): void {
  const captions = (p: Project) =>
    typeof p.captions?.style === "object" ? p.captions.style.font : undefined;
  const had = new Map(was.texts.map((t) => [t.id, t.font]));
  const asked = [
    ...next.texts.filter((t) => t.font !== had.get(t.id)).map((t) => t.font),
    ...(captions(next) === captions(was) ? [] : [captions(next)]),
  ].filter((f): f is string => typeof f === "string");
  if (!asked.length) return;
  const library = libraryFonts(resolve(file));
  const gone = asked.find((name) => !findFont(name, library));
  if (gone === undefined) return;
  throw new Error(
    `There's no font ${JSON.stringify(gone)}. A text or the captions can be set in ${fontChoices(library)}${library.length ? "" : ", or a font file put in the project's assets/fonts"}.`,
  );
}
