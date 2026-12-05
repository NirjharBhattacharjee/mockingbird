/**
 * Renders one HTML page and prints, as one JSON line, how many frames it
 * drew, the sounds it asks for and the fonts its text was drawn in. `mockingbird mcp` starts this in its own
 * process under macOS's sandbox with the network denied, so the page, and
 * the Chrome it renders in, can't break mockingbird's one-download rule
 * (ARCHITECTURE.md §9) or take the server down with it. Arguments are one
 * JSON object: renderHtml's options plus `script` (the page) and `chrome`;
 * or, with `music`, renderMusic's options, `script` being the generator.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderHtml, renderMusic } from "@mockingbird/motion";
import { PLUGIN } from "../guide.ts";

const {
  script,
  chrome,
  music,
  folders: more = [],
  ...options
} = JSON.parse(process.argv[2] ?? "{}");
// The page reads files only from its own folder, its fonts' and the plugin's kit, styles and generators (#312).
const fonts: { url: string }[] = options.fonts ?? [];
const folders = [
  ...new Set([
    dirname(script),
    PLUGIN,
    ...fonts.map((f) => dirname(fileURLToPath(f.url))),
    ...more,
  ]),
];

/** A list of sounds with paths from the page's folder. */
function soundsOf(listed: unknown, where: string) {
  if (listed !== undefined && listed !== null && !Array.isArray(listed)) {
    throw new Error(`${where} must be a list of { path, at, volume, loop, duck }.`);
  }
  return (listed ?? []).map((sound: { path?: unknown }, i: number) => {
    const path = resolve(dirname(script), String(sound?.path));
    if (!existsSync(path)) throw new Error(`audio[${i}]: there's no file at ${path}`);
    return { ...sound, path };
  });
}

try {
  if (music) {
    await renderMusic(script, { chrome, folders, ...options });
    console.log(JSON.stringify({ made: true }));
    process.exit(0);
  }
  let sounds: unknown[] = [];
  const warnings: string[] = [];
  let fonts: string[] = [];
  const frames = await renderHtml(script, {
    ...options,
    chrome,
    folders,
    // Checked once the page has loaded, before drawing, so a typo costs no render.
    onLoad: ({ audio }) => {
      sounds = soundsOf(audio, `${script}'s \`mockingbird.audio\``);
    },
    onWarning: (w) => warnings.push(w),
    onFonts: (used) => {
      fonts = used;
    },
  });
  console.log(JSON.stringify({ frames, sounds, fonts, warnings }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
