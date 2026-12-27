import { readdirSync, statSync } from "node:fs";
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

/** What the page is built from: its own source, the package it shares with the server, and the versions of what it depends on. */
const SOURCES = [
  ...["src", "index.html", "build.ts", "package.json"].map((n) => join(ROOT, "apps", "web", n)),
  join(ROOT, "packages", "wire", "src"),
  join(ROOT, "bun.lock"),
];

/**
 * Whether any of `sources` (files, or folders looked through) changed after
 * the page at `index` was built, or there's no page yet. A checkout that took
 * new code would otherwise go on serving the page it built before (#559).
 */
export function stale(index: string, sources = SOURCES): boolean {
  const built = statSync(index, { throwIfNoEntry: false })?.mtimeMs;
  if (built === undefined) return true;
  const newer = (path: string): boolean => {
    const s = statSync(path, { throwIfNoEntry: false });
    if (!s) return false;
    return s.isDirectory()
      ? readdirSync(path).some((n) => newer(join(path, n)))
      : s.mtimeMs > built;
  };
  return sources.some(newer);
}

let building: Promise<unknown> | undefined;
/** Checked once a start: the source doesn't change under a running engine that anyone should see. */
let checked = false;

/** Builds the page once, for a checkout where nobody has yet or one that changed since. Its output goes to stderr, never stdout. */
function build(): Promise<unknown> {
  building ??= Bun.spawn([process.execPath, "apps/web/build.ts"], {
    cwd: ROOT,
    env: { ...process.env, DO_NOT_TRACK: "1" }, // Bun's crash report (@mockingbird/privacy)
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
  const index = join(dir, "index.html");
  if (dir === PAGE) {
    // Before any file is served, the page's own included: a kept address of one would
    // otherwise get the old build. Every request waits for a build that's going, so none
    // gets the old page's files and the new one's mixed.
    if (!checked) {
      checked = true;
      if (stale(index)) void build();
    }
    await building;
  }
  const file = resolve(dir, `.${name}`);
  const inside = relative(dir, file);
  if (inside && !inside.startsWith(`..${sep}`) && inside !== ".." && isFile(file)) {
    return new Response(Bun.file(file));
  }
  if (isFile(index)) return new Response(Bun.file(index));
  return new Response(NOT_BUILT, { headers: { "content-type": "text/html; charset=utf-8" } });
}
