import { type PageFont, pageFonts } from "@mockingbird/motion";
import type { CaptionStyle } from "./index.ts";

/**
 * Text height: a share of a tall video's width, as Shorts captions are, or of
 * a wide video's height, as subtitles are (#127). A style's outline is a share of it.
 */
const TALL_TEXT = 0.075;
const WIDE_TEXT = 0.05;
/** How much of the width a line may take before it wraps: subtitles keep clear of the corners. */
const TALL_LINE = 0.9;
const WIDE_LINE = 0.6;

/** Where a text sits and how it's set, when that isn't as the captions are (#396). */
export type Placed = {
  /** Its middle across the picture, from 0 at the left to 1 at the right; 0.5 unless told. */
  x?: number;
  /** Its letters' height as a multiple of a caption's; 1 unless told. */
  size?: number;
  /** The family it's set in, before the style's. */
  font?: string;
  /** That family's file, when it's one from the project's library. */
  fontFile?: string;
};

/** What's drawn as one picture: a caption's words, or a text's with where it sits and how it's set. */
export type Line = string | ({ text: string } & Placed);

export const wordsOf = (line: Line) => (typeof line === "string" ? line : line.text);

/**
 * A text as a line. Placed, sized and set as the captions are, it's its words
 * alone, so it's drawn from the page, and kept under the key, it always was.
 */
export const lineOf = ({ text, x, size, font, fontFile }: { text: string } & Placed): Line =>
  (x ?? 0.5) === 0.5 && (size ?? 1) === 1 && !font ? text : { text, x, size, font, fontFile };

/**
 * The families a line is drawn in, in order: its own, the style's, then Noto
 * for scripts they lack (Han in `han`'s order) and for emoji. A family that
 * isn't there, or whose file won't load, is passed over for the next. No
 * system font: one would draw differently on every machine (#276).
 */
const families = (fonts: string[], han: string[]) =>
  [
    ...fonts.map((font) => `"${font}"`),
    ...["Bengali", "Devanagari", "Arabic", "Hebrew", "Thai", "Tamil", ...han].map(
      (script) => `"Noto Sans ${script}"`,
    ),
    '"Noto Color Emoji"',
    "sans-serif",
  ].join(",");

/** A word, and whether it's highlighted. */
type Piece = { text: string; lit: boolean; key?: boolean; glue?: boolean };

/**
 * A caption's paragraphs, each its words: `*marked*` ones lit (the spoken
 * word), `**marked**` ones keywords. A mark inside a word, as in Chinese or
 * Japanese with no spaces (`这是*一*个`), splits it into pieces drawn with no
 * space between (`glue`).
 */
export function pieces(text: string): Piece[][] {
  return text.split("\n").map((paragraph) =>
    paragraph
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((word) =>
        word
          .split(/(\*\*[^*]+\*\*|\*[^*]+\*)/)
          .filter(Boolean)
          .map((part, i) => {
            const glue = i > 0 ? { glue: true } : {};
            if (/^\*\*[^*]+\*\*$/.test(part))
              return { text: part.slice(2, -2), lit: false, key: true, ...glue };
            const lit = /^\*[^*]+\*$/.test(part);
            return { text: lit ? part.slice(1, -1) : part, lit, ...glue };
          }),
      ),
  );
}

/**
 * The script that draws `line` in the page, as wide as the picture, and
 * answers with how tall it came out. A line's words are centred in the
 * picture. A text with an `x` is a block as wide as its longest line, each
 * line centred in it, with its middle at `x`; near a side the block stops at
 * the picture's edge instead of running off it.
 */
export function linePage(
  line: Line,
  {
    side,
    height,
    style,
    han,
    fonts,
  }: { side: number; height: number; style: CaptionStyle; han: string[]; fonts: PageFont[] },
): string {
  const { x = 0.5, size: scale = 1, font }: Placed = typeof line === "string" ? {} : line;
  const tall = height >= side;
  const size = Math.round(Math.round(tall ? side * TALL_TEXT : height * WIDE_TEXT) * scale);
  const outline = size * style.outline;
  // ponytail: a character is taken as half the text height wide, so maxChars is about that many.
  const margin = Math.max(
    (side * (1 - (tall ? TALL_LINE : WIDE_LINE))) / 2,
    style.maxChars ? (side - style.maxChars * size * 0.5) / 2 : 0,
  );
  const placed = x !== 0.5;
  // The outline is a stroke centred on each glyph's edge with the fill painted
  // over its inner half, as Core Graphics drew it before #155.
  const css = [
    // A placed block wraps where a centred line does, and keeps only its outline's room around it.
    ...(placed
      ? ["width:max-content", `max-width:${Math.min(side, side - 2 * margin + 2 * outline)}px`]
      : [`width:${side}px`]),
    "box-sizing:border-box",
    placed ? `padding:${outline}px` : `padding:${outline}px ${margin}px`,
    "text-align:center",
    `font:${style.weight} ${size}px/normal ${families([...(font ? [font] : []), style.font], han)}`,
    `color:${style.fill}`,
    `-webkit-text-stroke:${outline}px ${style.stroke}`,
    "paint-order:stroke fill",
    "overflow-wrap:anywhere",
    ...(style.upper ? ["text-transform:uppercase"] : []),
    ...(style.tracking ? [`letter-spacing:${style.tracking}em`] : []),
    ...(style.shadow ? [`text-shadow:0 ${size * 0.05}px ${size * 0.2}px rgba(0,0,0,0.6)`] : []),
    // Arabic and Hebrew read right to left, each paragraph by its own first letter (#276).
    "unicode-bidi:plaintext",
  ].join(";");
  const key = `color:${style.keyword ?? style.active};font-size:1.15em`;
  // The spoken word: its colour, on a pill without the outline if there's one.
  const lit = [
    `color:${style.active}`,
    ...(style.pop && style.pop !== 1 ? [`font-size:${style.pop}em`] : []),
    ...(style.pill
      ? [
          `background:${style.pill}`,
          "-webkit-text-stroke:0",
          "text-shadow:none",
          "padding:0 0.18em",
          "border-radius:0.22em",
          "box-decoration-break:clone",
        ]
      : []),
  ].join(";");
  // Once the fonts are in, the block is as wide as it will be: its middle goes to x, kept inside the picture.
  const place = placed
    ? `
          const wide = box.getBoundingClientRect().width;
          box.style.marginLeft = Math.round(Math.max(0, Math.min(${side} - wide, ${x * side} - wide / 2))) + "px";`
    : "";
  // Built with textContent, so a caption is only ever text, never markup.
  return `(async () => {
          if (!document.fonts.size) { ${pageFonts(fonts)} }
          while (document.readyState !== "complete") await new Promise((r) => setTimeout(r, 10));
          document.body.style.margin = "0";
          const box = document.createElement("div");
          box.style.cssText = ${JSON.stringify(css)};
          ${JSON.stringify(pieces(wordsOf(line)))}.forEach((words, p) => {
            if (p) box.append(document.createElement("br"));
            words.forEach((word, w) => {
              if (w && !word.glue) box.append(" ");
              const span = document.createElement("span");
              span.textContent = word.text;
              if (word.lit) span.style.cssText = ${JSON.stringify(lit)};
              if (word.key) span.style.cssText = ${JSON.stringify(key)};
              box.append(span);
            });
          });
          document.body.replaceChildren(box);
          await document.fonts.ready;${place}
          return Math.ceil(box.getBoundingClientRect().height);
        })()`;
}
