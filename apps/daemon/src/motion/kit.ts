import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN } from "../guide.ts";

/** The motion kit, as the URL a page imports it from. */
export const KIT_URL = pathToFileURL(join(PLUGIN, "skills", "motion-graphics", "kit.js")).href;
/** The explainer styles (whiteboard, comic and the rest), as the URL a page imports them from. */
export const STYLES_URL = pathToFileURL(
  join(PLUGIN, "skills", "motion-graphics", "styles.js"),
).href;
/** three.js, pinned and shipped with the plugin, as the URL a page imports it from (#270). */
export const THREE_URL = pathToFileURL(
  join(PLUGIN, "skills", "motion-graphics", "vendor", "three.module.min.js"),
).href;
/** three.js's add-ons for light and post-processing (#275): RoomEnvironment, EffectComposer, bloom, depth of field. */
export const THREE_ADDONS_URL = pathToFileURL(
  join(PLUGIN, "skills", "motion-graphics", "vendor", "three-addons.min.js"),
).href;
/** What a page can import by name, and where each one is. */
const NAMED = {
  KIT: KIT_URL,
  STYLES: STYLES_URL,
  THREE: THREE_URL,
  THREE_ADDONS: THREE_ADDONS_URL,
};

/** Where a filled-in copy of `script` goes: hidden, beside it. */
const copyOf = (script: string) =>
  join(dirname(script), `.${basename(script)}.${process.pid}-${Date.now()}.html`);

/** An import map in a page. */
const MAP = /<script\b[^>]*\btype\s*=\s*["']?importmap\b[^>]*>[^<]*<\/script>/gi;

/**
 * A template imports the kit `from "KIT"`, and motion fills it in (#213): an
 * agent replacing it by hand hit the template's comment first, and a Windows
 * path isn't a URL. The filled-in copy goes beside the page, so the page's own
 * files are where it says. `from "STYLES"`, `from "THREE"` and
 * `from "THREE_ADDONS"` are filled in the same way, and so is each name an import map leads to, for a file
 * beside the page that imports three.js as `three` (#967). Returns the page to load: `script` itself when it imports none.
 */
export function withKit(script: string): string {
  const html = readFileSync(script, "utf8");
  const page = Object.entries(NAMED).reduce(
    (page, [name, url]) =>
      page
        .replaceAll(`from "${name}"`, () => `from ${JSON.stringify(url)}`)
        .replace(MAP, (map) =>
          map.replace(
            new RegExp(`(:\\s*)"${name}"`, "g"),
            (_, colon) => colon + JSON.stringify(url),
          ),
        ),
    html,
  );
  if (page === html) return script;
  const copy = copyOf(script);
  writeFileSync(copy, page);
  return copy;
}

/** A frame with its own seed, as templates/sheet.html has (#971): the part up to its `src`, and that. */
const FRAME = /(<iframe\b(?=[^>]*\bdata-seed\b)[^>]*?\ssrc\s*=\s*")([^"]+)(?=")/gi;

/**
 * `withKit` for `script` and for each page it shows in a frame with `data-seed`, which imports the
 * kit by name too. Returns the page to load and the copies made, for the caller to remove.
 */
export function withFrames(script: string): { page: string; made: string[] } {
  const top = withKit(script);
  const made = top === script ? [] : [top];
  const html = readFileSync(top, "utf8");
  const filled = new Map<string, string>();
  const framed = html.replace(FRAME, (all, before: string, src: string) => {
    const child = resolve(dirname(script), src);
    if (!/\.html?$/i.test(src) || !existsSync(child)) return all;
    let to = filled.get(child);
    if (!to) {
      to = withKit(child);
      filled.set(child, to);
      if (to !== child) made.push(to);
    }
    return to === child ? all : before + pathToFileURL(to).href;
  });
  if (framed === html) return { page: top, made };
  const page = top === script ? copyOf(script) : top;
  if (page !== top) made.push(page);
  writeFileSync(page, framed);
  return { page, made };
}
