import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";

/**
 * Drawn caption lines kept between renders (#567): a long video's captions
 * took seconds to draw again after every change. A line is keyed by its
 * page (its words and look), the Chrome that draws it (its file's path,
 * size and time, which an update changes) and `salt`, whatever
 * else changes the picture, such as the font files.
 */
export type LineCache = { dir: string; salt: string };

/** Where each page's line is kept, and whether it's there; marked used, so a trim leaves it while it's read. */
export function keptLines(pages: string[], chrome: string, cache: LineCache) {
  const s = statSync(chrome, { throwIfNoEntry: false });
  const drawer = [chrome, s?.size ?? 0, s?.mtimeMs ?? 0];
  return pages.map((page) => {
    const key = createHash("sha256").update(JSON.stringify([cache.salt, drawer, page]));
    const file = join(cache.dir, `${key.digest("hex").slice(0, 32)}.png`);
    if (!existsSync(file)) return { file, hit: false };
    try {
      utimesSync(file, new Date(), new Date());
    } catch {}
    return { file, hit: true };
  });
}

/** Each drawn line copied to where it's kept, through a temp name so no reader sees half a file. */
export function keep(drawn: [from: string, to: string][], dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    for (const [from, to] of drawn) {
      const part = `${to}.${process.pid}-${randomUUID()}.part`;
      copyFileSync(from, part);
      renameSync(part, to);
    }
  } catch {
    // A cache that can't be written only means drawing them again next time.
  }
}
