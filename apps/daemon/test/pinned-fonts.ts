import { fontFaces, missingFonts } from "../src/install/fonts.ts";

/**
 * `fontFaces()`, for a test that judges what's drawn. Without one of them a page draws in a
 * fallback and only warns, and what fails then is the picture: a style's text at 2.6:1 (#1157).
 */
export function pinnedFonts() {
  const missing = missingFonts();
  if (missing.length) {
    throw new Error(
      `MOCKINGBIRD_HOME lacks pinned fonts (${[...new Set(missing)].join(", ")}). Run \`mockingbird models pull chrome\`, or unset it.`,
    );
  }
  return fontFaces();
}
