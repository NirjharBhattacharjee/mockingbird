import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { Refuse } from "./runs.ts";

/**
 * Saves a file the page sent under `<home>/uploads/<random>/`, keeping only
 * its name's last part. A page in a plain browser can't give a file's path,
 * so it sends the file itself.
 */
export async function upload(home: string, req: Request, url: URL): Promise<{ path: string }> {
  const given = url.searchParams.get("name") ?? "";
  const name = basename(given.replaceAll("\\", "/"))
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters can't be in a file name.
    .replace(/[\u0000-\u001f:*?"<>|]+/g, " ")
    .replace(/^[.\s]+|\s+$/g, "");
  if (!name) throw new Refuse(400, "Give the file a name.");
  const folder = join(home, "uploads", randomBytes(8).toString("hex"));
  const path = join(folder, name);
  const inside = relative(folder, path);
  if (inside !== name) throw new Refuse(400, "That file name can't be used. Rename the file.");
  mkdirSync(folder, { recursive: true });
  const out = Bun.file(path).writer();
  try {
    // Streamed to disk: a video can be bigger than memory.
    for await (const chunk of req.body ?? []) out.write(chunk);
    await out.end();
  } catch (error) {
    // A send cut off part way leaves nothing behind (#426).
    await Promise.resolve(out.end()).catch(() => {});
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return { path };
}
