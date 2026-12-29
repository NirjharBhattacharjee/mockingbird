import { lastMissing } from "@mockingbird/versions";
import type { State } from "@mockingbird/wire";
import { Refuse } from "./refuse.ts";

/**
 * What the page says while there's no git to run (#1361), and the button that opens Apple's
 * installer. Only memory is read here: the server looks for git by itself (`watchGit`).
 */

const HERE_ONLY =
  "Apple's installer can't be opened from here. Run `xcode-select --install` in Terminal on the Mac that runs mockingbird.";
/** Apple's window can take a moment to show, and a second press would open another. */
const TWICE_MS = 2 * 60_000;

/** Opens Apple's window, and says whether it did. */
export type OpenInstaller = () => Promise<boolean>;

const openInstaller: OpenInstaller = async () => {
  const p = Bun.spawn(["xcode-select", "--install"], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: 10_000,
  });
  return (await p.exited) === 0;
};

/**
 * `ownWindow` is whether the desktop app started this server: its link then goes to a window on
 * this computer and nowhere else. One printed in a terminal can be opened through a tunnel, whose
 * requests look the same as this computer's, so no page of that server gets the button.
 */
export function needs(ownWindow: boolean, open = openInstaller) {
  let asked = Number.NEGATIVE_INFINITY;
  return {
    now(): State["needs"] {
      const m = lastMissing();
      if (!m) return;
      const install = ownWindow && m.reason === "tools";
      return {
        reason: m.reason,
        ...(m.version && { version: m.version }),
        ...(m.command && { command: m.command }),
        said: install ? m.what : m.said,
        ...(install && { install }),
      };
    },
    async install(): Promise<Record<string, never>> {
      if (!ownWindow) throw new Refuse(403, HERE_ONLY);
      if (lastMissing()?.reason !== "tools") {
        throw new Refuse(409, "Apple's command line tools are on this Mac already.");
      }
      const at = performance.now();
      if (at - asked < TWICE_MS) {
        throw new Refuse(409, "Apple's installer is already open on this Mac.");
      }
      asked = at;
      if (await open().catch(() => false)) return {};
      asked = Number.NEGATIVE_INFINITY;
      throw new Refuse(
        409,
        "Apple's installer didn't open. Run `xcode-select --install` in Terminal.",
      );
    },
  };
}
