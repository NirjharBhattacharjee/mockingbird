import { existsSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/** The repository's root, where `bun apps/web/build.ts` runs. */
const ROOT = resolve(import.meta.dir, "..", "..", "..", "..");

/** The built page, which `bun run build:web` writes. */
export const PAGE = join(ROOT, "apps", "web", "dist");

const NOT_BUILT = `<!doctype html>
<meta charset="utf-8">
<title>mockingbird</title>
<p>The workspace's page isn't built yet. Run <code>bun run build:web</code> in mockingbird's folder, then reload this page.</p>`;

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

let building: Promise<unknown> | undefined;

/** Builds the page once, for a checkout where nobody has yet. Its output goes to stderr, never stdout. */
function build(): Promise<unknown> {
  building ??= Bun.spawn([process.execPath, "apps/web/build.ts"], {
    cwd: ROOT,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
  }).exited.catch(() => {});
  return building;
}

/**
 * A file from the built page, or its `index.html` for any other address, so
 * the page can name its own views in the path.
 */
export async function page(dir: string, pathname: string): Promise<Response> {
  let name: string;
  try {
    name = decodeURIComponent(pathname);
  } catch {
    name = "/";
  }
  const file = resolve(dir, `.${name}`);
  const inside = relative(dir, file);
  if (inside && !inside.startsWith(`..${sep}`) && inside !== ".." && isFile(file)) {
    return new Response(Bun.file(file));
  }
  const index = join(dir, "index.html");
  if (!existsSync(index) && dir === PAGE) await build();
  if (isFile(index)) return new Response(Bun.file(index));
  return new Response(NOT_BUILT, { headers: { "content-type": "text/html; charset=utf-8" } });
}
