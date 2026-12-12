import { rm } from "node:fs/promises";

/**
 * Best-effort removal of one file. On Windows a file something still holds
 * fails with EBUSY or EPERM for a moment, and `rm`'s `maxRetries` only applies
 * with `recursive`, which would also delete a folder, so retry here. Gives up
 * silently after `tries`: the caller is already handling a worse error.
 */
export async function removeFile(
  path: string,
  remove: (path: string, options: { force: true }) => Promise<void> = rm,
  tries = 5,
): Promise<void> {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await remove(path, { force: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "EBUSY" && code !== "EPERM") || attempt === tries) return;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
