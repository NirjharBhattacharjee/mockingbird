import type { WebContents } from "electron";

/** A question with two answers; resolves to whether the first was picked. */
export type Ask = (q: {
  message: string;
  detail: string;
  buttons: [string, string];
}) => Promise<boolean>;

const TRIES = 3;
const WITHIN_MS = 60_000;

/** Says, at each crash, whether to load the page again without asking: three times a minute at most. */
export function crashLimit(now: () => number = Date.now): () => boolean {
  let times: number[] = [];
  return () => {
    times = times.filter((t) => now() - t < WITHIN_MS);
    if (times.length >= TRIES) return false;
    times.push(now());
    return true;
  };
}

/**
 * Loads the page again when its process ends, as when memory runs out (#1358): Electron leaves
 * the window blank. One that keeps ending is left until the person says so. Reloading keeps the
 * address and the page's cookie, so the token isn't used again. `running` is whether the engine
 * is: without it there's no page to load, and starting it again loads one.
 */
export function reloadCrashed(
  web: Pick<WebContents, "on" | "isDestroyed" | "getURL" | "reload" | "loadURL">,
  o: { url(): string; running(): boolean; ask: Ask; quit(): void; mayRetry?: () => boolean },
) {
  const mayRetry = o.mayRetry ?? crashLimit();
  web.on("render-process-gone", async (_e, { reason }) => {
    // With the engine down there's nothing to load or to ask: starting it again loads a page.
    if (reason === "clean-exit" || web.isDestroyed() || !o.running()) return;
    const go =
      mayRetry() ||
      (await o.ask({
        message: "mockingbird's page keeps stopping",
        detail:
          "This computer may be short of memory. Close other apps, then load the page again. Agents and renders are still going.",
        buttons: ["Load it again", "Quit"],
      }));
    if (!go) return o.quit();
    // Not from inside the event: the process that ended is still being cleared away.
    setImmediate(() => {
      if (web.isDestroyed() || !o.running()) return;
      if (web.getURL()) web.reload();
      else void web.loadURL(o.url()).catch(() => {}); // it ended before its first page
    });
  });
}

/** The new engine's address, token included, at the thread that was open: the page keeps that after the #. */
export function backTo(url: string, shown: string): string {
  const u = new URL(url);
  if (URL.canParse(shown)) u.hash = new URL(shown).hash;
  return u.href;
}
