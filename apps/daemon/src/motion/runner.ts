/**
 * Renders one HTML page and prints, as one JSON line, how many frames it
 * drew, the sounds it asks for and the fonts its text was drawn in. `mockingbird mcp` starts this in its own
 * process under macOS's sandbox with the network denied, so the page, and
 * the Chrome it renders in, can't break mockingbird's one-download rule
 * (ARCHITECTURE.md §9) or take the server down with it. Arguments are one
 * JSON object: renderHtml's options plus `script` (the page) and `chrome`;
 * or, with `music`, renderMusic's options, `script` being the generator.
 * With `askVideo`, a page that wants a video and has none isn't drawn: it prints `needsVideo` (#978).
 * With `reportFrames`, a `FRAME done count` line comes first for each frame captured.
 */
import "@mockingbird/privacy";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderHtml, renderMusic } from "@mockingbird/motion";
import { PLUGIN } from "../guide.ts";
import { FRAME } from "./frames.ts";

const {
  script,
  chrome,
  music,
  folders: more = [],
  reportFrames,
  askVideo,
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

let needsVideo = false;
try {
  if (music) {
    await renderMusic(script, { chrome, folders, ...options });
    console.log(JSON.stringify({ made: true }));
    process.exit(0);
  }
  let sounds: unknown[] = [];
  const warnings: string[] = [];
  let fonts: string[] = [];
  let told = 0;
  let read: { files: string[]; cues: boolean } | undefined;
  const frames = await renderHtml(script, {
    ...options,
    chrome,
    folders,
    // Checked once the page has loaded, before drawing, so a typo costs no render.
    onLoad: ({ audio, drawVideo }) => {
      if (askVideo && drawVideo) {
        needsVideo = true;
        throw new Error("the page draws the video under it");
      }
      sounds = soundsOf(audio, `${script}'s \`mockingbird.audio\``);
    },
    onWarning: (w) => warnings.push(w),
    onFonts: (used) => {
      fonts = used;
    },
    onRead: (r) => {
      read = r;
    },
    // A line a frame at most ten times a second, and the last: `sandboxed` tells its caller (#734).
    ...(reportFrames && {
      onFrame: (done: number, count: number) => {
        if (done < count && Date.now() - told < 100) return;
        told = Date.now();
        console.log(`${FRAME} ${done} ${count}`);
      },
    }),
  });
  console.log(JSON.stringify({ frames, sounds, fonts, warnings, read }));
} catch (error) {
  if (needsVideo) {
    console.log(JSON.stringify({ needsVideo }));
    process.exit(0);
  }
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
