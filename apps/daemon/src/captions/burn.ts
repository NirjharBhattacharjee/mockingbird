import {
  type CaptionStyle,
  captionStyle,
  findFont,
  libraryFace,
  libraryFonts,
  type Placed,
} from "@mockingbird/captions";
import type { PageFont } from "@mockingbird/motion";
import type { Compiled } from "@mockingbird/timeline";
import { findChrome } from "../install/chrome.ts";
import { fontFaces } from "../install/fonts.ts";
import { lookCaptions } from "./style.ts";

/**
 * The fonts for drawing captions and texts: the pinned ones that are
 * downloaded, and the library files `style` and `texts` are set in (#396).
 * Only those of the library, each loaded from its file when text needs it,
 * so a folder of big fonts costs a render nothing.
 */
export function captionFonts(style: CaptionStyle, texts: Placed[]): PageFont[] {
  const own = new Map<string, string>();
  for (const { font, fontFile } of [style, ...texts]) if (font && fontFile) own.set(font, fontFile);
  return [...fontFaces(), ...[...own].map(([family, file]) => libraryFace(family, file))];
}

/**
 * A warning for render's result when the captions' font isn't downloaded:
 * they're drawn in a fallback, not refused (#276; degrade, don't break).
 */
export function captionFontWarning(captions: string | undefined, style: CaptionStyle): string {
  if (!captions?.trim() || !findChrome() || style.fontFile) return "";
  if (fontFaces().some((f) => f.family === style.font)) return "";
  return `. Warning: the captions' font, ${style.font}, isn't downloaded, so they're drawn in a fallback font; run \`mockingbird models pull chrome\``;
}

/**
 * The caption style and texts of the project in `file` with each font found
 * (#396): a pinned family, or a file in the project's library, which comes
 * with its file. A font that isn't there any more is left out, so the
 * captions are drawn in their style's own font and a text in the captions',
 * and `warning` says so for render's result. It never fails the render.
 */
export function projectFonts(file: string, cut: Pick<Compiled, "captions" | "texts">) {
  const library = libraryFonts(file);
  const warnings: string[] = [];
  const given = lookCaptions(cut.captions?.style, "captions.style");
  const asked = given && typeof given === "object" && "font" in given ? given.font : undefined;
  const gone = typeof asked === "string" && !findFont(asked, library);
  if (gone) {
    warnings.push(
      `the captions' font, ${asked}, isn't in the project's assets/fonts any more, so they're drawn in their style's own font`,
    );
  }
  const style = captionStyle(
    gone ? { ...(given as object), font: undefined } : given,
    "captions.style",
    library,
  );
  const pulled = new Set(fontFaces().map((f) => f.family));
  const texts = cut.texts.map((t): Compiled["texts"][number] & Placed => {
    if (t.font === undefined) return t;
    const found = findFont(t.font, library);
    if (found?.file || (found && pulled.has(found.family))) {
      return { ...t, font: found.family, fontFile: found.file };
    }
    warnings.push(
      found
        ? `the font ${t.font} isn't downloaded, so the text set in it is drawn in the captions' font; run \`mockingbird models pull chrome\``
        : `the font ${t.font} isn't in the project's assets/fonts any more, so the text set in it is drawn in the captions' font`,
    );
    const { font: _, ...rest } = t;
    return rest;
  });
  // With no Chrome nothing is drawn, and render says that instead.
  const said = findChrome() ? [...new Set(warnings)].map((w) => `. Warning: ${w}`).join("") : "";
  return { style, texts, warning: said };
}

/**
 * A warning for render's result when Chrome couldn't load a font's file, a
 * damaged one say (#396): what was set in it is drawn in the next font it can
 * use, the captions' for a text.
 */
export function unloaded(
  drawn: { files: string[]; unloaded?: string[] } | { error: string },
): string {
  const lost = "unloaded" in drawn ? (drawn.unloaded ?? []) : [];
  return lost.length
    ? `. Warning: Chrome couldn't load the font ${lost.join(", ")}, so what's set in it is drawn in the next font it can use`
    : "";
}
