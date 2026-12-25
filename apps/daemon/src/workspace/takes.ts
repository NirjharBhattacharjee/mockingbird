import { statSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { kindOf, type LibraryKind } from "@mockingbird/wire";
import { isHeif } from "../inspect/photo.ts";
import { seekable } from "../inspect/stream.ts";
import { type Probed, read } from "./probe.ts";

/** What the library takes, and the sentence for the user when it doesn't. */

/** Why the library doesn't take `name`, whatever's in it, or undefined. */
export const notDrawn = (name: string) =>
  /\.svg$/i.test(name)
    ? `mockingbird can't put ${name} in a video, because it's a drawing (SVG). Save it as a PNG and add that.`
    : undefined;

/** What `source` is and what ffprobe says of it, or why it can't come in. */
export async function takes(
  source: string,
): Promise<{ error: string } | { kind: LibraryKind; seen?: Probed }> {
  const name = basename(source);
  const stat = isAbsolute(source) ? statSync(source, { throwIfNoEntry: false }) : undefined;
  if (!stat?.isFile()) return { error: `${name} isn't a file on this computer.` };
  const kind = kindOf(source);
  if (!kind) {
    return { error: `mockingbird can't use ${name}. It takes video, sound, pictures and fonts.` };
  }
  const drawing = notDrawn(name);
  if (drawing) return { error: drawing };
  if (stat.size === 0) return { error: `${name} is empty, so it wasn't added.` };
  // Without ffprobe a file is let in unread: degrade, don't break.
  if (kind !== "footage" || !Bun.which("ffprobe")) return { kind };
  const seen = await read(source);
  if (seen?.streams) return { kind, seen };
  return { error: `mockingbird can't read ${name} as a video. It may be damaged, or not a video.` };
}

/**
 * Why the photo `file`, just brought in, can't be used, or undefined. It's made a PNG here (#898),
 * which its thumbnail and the render then find. Without ffmpeg it's let in unread, as footage is.
 */
export async function unreadable(file: string, home: string): Promise<string | undefined> {
  if (!isHeif(file) || !Bun.which("ffmpeg") || !Bun.which("ffprobe")) return;
  try {
    await seekable(file, home);
  } catch (error) {
    console.error(`mockingbird: ${(error as Error).message}`);
    return `mockingbird can't read ${basename(file)}: it may be damaged, or this computer's ffmpeg can't open that kind of photo. Save it as a JPEG and add that.`;
  }
}
