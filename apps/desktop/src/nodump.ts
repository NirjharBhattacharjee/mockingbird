import { execFile } from "node:child_process";
import type { WebContents } from "electron";

/**
 * On Linux with the sandbox on, a system crash reporter can hold a page that crashed by itself for
 * over a minute, and Electron isn't told it has ended (#1368). A core limit of 1 is how the kernel
 * is told to skip the reporter; a limit of 0 doesn't stop one that reads from a pipe. It's set on
 * each page's own process, which Electron starts from a helper this app can't set it on. Without
 * util-linux's `prlimit` it's as before.
 */
export function keepOutOfDumps(
  web: Pick<WebContents, "on" | "getOSProcessId">,
  platform: NodeJS.Platform = process.platform,
  run: typeof execFile = execFile,
) {
  if (platform !== "linux") return;
  // Another page can be another process, as after a crash.
  web.on("did-navigate", () => {
    const pid = web.getOSProcessId();
    if (pid <= 0) return;
    run("prlimit", ["--pid", String(pid), "--core=1:1"], (e) => {
      if (e) process.stderr.write(`a crash here may leave the window blank: ${e.message}\n`);
    });
  });
}
