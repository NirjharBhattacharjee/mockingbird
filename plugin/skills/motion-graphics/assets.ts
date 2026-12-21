// The kit's files in assets/. This sits beside kit.js, not in kit/: import.meta.url
// is kit.js's address once bundled, so only a module in the same folder finds
// assets/ both there and when Bun runs the source.

/** This file's folder, in Bun and in the page alike. */
// A file URL's path is "/D:/..." on Windows; the drive letter starts a path there (#202).
const DIR = decodeURIComponent(new URL(".", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

/** A sound effect that ships with the kit: whoosh, pop, tick, impact, riser, shimmer, click. */
export const sfx = (name: string) => `${DIR}/assets/sfx/${name}.wav`;

// The page loads it as a URL: a native "D:/..." path reads as a URL scheme on Windows.
export const GRAIN = new URL("assets/grain.png", import.meta.url).href;
/** Paper and masking tape for the collage pieces (#255), made by assets/make.sh. */
export const PAPER = new URL("assets/paper.png", import.meta.url).href;
export const TAPE = new URL("assets/tape.png", import.meta.url).href;
