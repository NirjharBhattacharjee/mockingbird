import { getPref, setPref } from "./prefs";

/**
 * The page's look: its theme and the type it's set in, kept in the settings.
 * A theme is a data-theme on <html> (themes/*.css hold the colours); the
 * type is the --font-ui variable. Nothing is fetched: a font is one this
 * computer has.
 */

export const THEMES = [
  { id: "system", name: "System", note: "Follows the computer" },
  { id: "latte", name: "Latte", note: "Light" },
  { id: "frappe", name: "Frappé", note: "Soft dark" },
  { id: "macchiato", name: "Macchiato", note: "Dark" },
  { id: "mocha", name: "Mocha", note: "Deepest dark" },
  { id: "classic", name: "Classic", note: "The first palette" },
] as const;
export type Theme = (typeof THEMES)[number]["id"];

const SYSTEM_FONT =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const FONTS = [
  { id: "system", name: "System", stack: SYSTEM_FONT },
  { id: "rounded", name: "Rounded", stack: `ui-rounded, "SF Pro Rounded", ${SYSTEM_FONT}` },
  { id: "serif", name: "Serif", stack: 'ui-serif, "New York", Georgia, serif' },
  { id: "mono", name: "Mono", stack: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
  { id: "custom", name: "Custom", stack: SYSTEM_FONT },
] as const;
export type Font = (typeof FONTS)[number]["id"];

export type Look = { theme: Theme; font: Font; custom: string };

/** The look the settings hold, with anything unknown back to its default. */
export function lookOf(get: (name: string) => unknown = getPref): Look {
  const theme = get("theme");
  const font = get("font");
  const custom = get("fontName");
  return {
    theme: THEMES.some((t) => t.id === theme) ? (theme as Theme) : "system",
    font: FONTS.some((f) => f.id === font) ? (font as Font) : "system",
    custom: typeof custom === "string" ? custom.slice(0, 100) : "",
  };
}

/** The data-theme a theme sets: System follows the computer's light or dark. */
export const flavour = (theme: Theme, dark: boolean) =>
  theme === "system" ? (dark ? "mocha" : "latte") : theme;

/** A family name as CSS reads it, quoted, with nothing in it that could end the quote. */
export const quoted = (name: string) => `"${name.trim().replace(/[";{}<>\\]/g, "")}"`;

function width(family: string): number {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return 0;
  c.font = `72px ${family}`;
  return c.measureText("mmmmmmmmmmlli WQ@#0").width;
}

/**
 * Whether a family is on this computer. document.fonts.check() says yes to a
 * name it has never heard of, so this measures: text in a family that isn't
 * there comes out in the fallback, the same width as the fallback alone.
 */
export function installed(name: string, measure = width): boolean {
  if (!name.trim()) return false;
  return ["monospace", "serif", "sans-serif"].some(
    (fallback) => measure(`${quoted(name)}, ${fallback}`) !== measure(fallback),
  );
}

/** The CSS font stack a look sets the page in. A custom family that isn't there stays on System. */
export function stackOf(look: Look, has = installed): string {
  if (look.font === "custom")
    return has(look.custom) ? `${quoted(look.custom)}, ${SYSTEM_FONT}` : SYSTEM_FONT;
  return FONTS.find((f) => f.id === look.font)?.stack ?? SYSTEM_FONT;
}

const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
let easing: ReturnType<typeof setTimeout> | undefined;

/** Puts a look on the page now. `ease` fades the colours over --dur-3, which is 0 under reduced motion. */
export function applyLook(look: Look, ease = false): void {
  const html = document.documentElement;
  const ms = Number.parseFloat(getComputedStyle(html).getPropertyValue("--dur-3")) || 0;
  if (ease && ms > 0) {
    html.dataset.theming = "";
    clearTimeout(easing);
    easing = setTimeout(() => delete html.dataset.theming, ms + 40);
  }
  html.dataset.theme = flavour(look.theme, dark());
  html.style.setProperty("--font-ui", stackOf(look));
}

/** The look this window last saved: what its settings dialog is showing, so a pick is judged against it. */
let last: Look | undefined;

/**
 * Saves a look and puts it on the page. Only the fields that differ from
 * `was` are saved, so a theme picked here can't write this window's old font
 * over one picked in another window.
 */
export function saveLook(look: Look, was: Look = last ?? lookOf(), apply = applyLook): void {
  if (look.theme !== was.theme) setPref("theme", look.theme);
  if (look.font !== was.font) setPref("font", look.font);
  if (look.custom !== was.custom) setPref("fontName", look.custom);
  last = look;
  apply(lookOf(), true);
}

/** Follows the computer's light and dark while the theme is System. */
export function watchSystem(): void {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (lookOf().theme === "system") applyLook(lookOf(), true);
  });
}
