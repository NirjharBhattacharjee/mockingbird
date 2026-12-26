import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/** What a test's page is served by (#947): a server on 127.0.0.1 and the pinned Chrome. */

type Answer = (req: Request) => Response | undefined | Promise<Response | undefined>;

/**
 * Serves `fetch` and starts Chrome. `close` stops both, the server even when closing Chrome
 * throws.
 */
export async function serve(fetch: (req: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  const chrome = await launch().catch(async (error) => {
    await server.stop(true);
    throw error;
  });
  const close = async () => {
    try {
      await chrome.close();
    } finally {
      await server.stop(true);
    }
  };
  return { server, chrome, close };
}

/**
 * The built page, any path that isn't a file of it being its index. `own` answers what it
 * wants to first.
 */
export function servePage(own?: Answer) {
  const dist = buildPage();
  return serve(async (req) => {
    const path = join(dist, new URL(req.url).pathname);
    const answer = await own?.(req);
    if (answer) return answer;
    const file = statSync(path, { throwIfNoEntry: false })?.isFile();
    return new Response(Bun.file(file ? path : join(dist, "index.html")));
  });
}

/** An empty page that runs `script`, for a part of the workspace built on its own. */
export function serveScript(script: string) {
  return serve((req) =>
    new URL(req.url).pathname === "/page.js"
      ? new Response(script, { headers: { "content-type": "text/javascript" } })
      : new Response('<!doctype html><body><script type="module" src="/page.js"></script>', {
          headers: { "content-type": "text/html" },
        }),
  );
}

/** Saves a picture of the page as `name`.png, when MOCKINGBIRD_SHOTS names a folder. */
export async function shot(page: Page, name: string) {
  const shots = process.env.MOCKINGBIRD_SHOTS;
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
}
