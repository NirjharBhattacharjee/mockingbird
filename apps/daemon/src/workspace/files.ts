import { existsSync, lstatSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { WorkspaceProject } from "@mockingbird/store";
import { NoGit, Told } from "@mockingbird/versions";
import type { Imported, ImportFiles, Library, LibraryFile, LibraryKind } from "@mockingbird/wire";
import { isHeif } from "../inspect/photo.ts";
import { seekable } from "../inspect/stream.ts";
import { cameIn, noteCameIn } from "./came-in.ts";
import { ownFolder, remove, rename } from "./change-file.ts";
import { lengthsIn } from "./lengths.ts";
import { folderOf, importFile, KINDS, library, linkThreads } from "./library.ts";
import { seed } from "./probe.ts";
import { damagedVideos, FOLDER_GONE } from "./projects.ts";
import { render, kindOf as renderKind, renders, same, saving, send, titleOf } from "./renders.ts";
import { type Context, Refuse } from "./runs.ts";
import { still, stillFrom } from "./stills.ts";
import { takes, unreadable } from "./takes.ts";
import { usedBy, usedNow } from "./uses.ts";

/**
 * A project's library for the page (#392): what's in it, its finished
 * videos, each file and its picture, and bringing files in.
 */

const enc = encodeURIComponent;

/**
 * What a library file is served as. Only a picture, a sound, a video or a
 * font keeps its type. Anything else is plain bytes, so a file put in the
 * library can never be loaded by the page as a script or a page of its own.
 */
function typeOf(name: string): string {
  const type = Bun.file(name).type;
  return /^(video|audio|image|font)\//.test(type) ? type : "application/octet-stream";
}

/**
 * Each file in the library with its real path and when it came in. A file
 * may be a link to footage kept elsewhere. The folder it sits in has to be
 * the library's own, so a link put where `assets/music` should be shows and
 * serves nothing.
 */
function held(dir: string) {
  const roots = rootsOf(dir);
  return library(dir).flatMap((i) => {
    const path = i.path.split(sep).join("/");
    const found = really(dir, roots, path);
    return found ? [{ ...i, path, ...found }] : [];
  });
}

const rootsOf = (dir: string) =>
  ["footage", "assets"]
    .map((r) => join(dir, r))
    .filter((r) => existsSync(r))
    .map((r) => realpathSync.native(r));

/** Where the library file at `path` really is and when it came in, if its folder is the library's own. */
function really(dir: string, roots: string[], path: string) {
  try {
    const file = join(dir, path);
    const folder = realpathSync.native(dirname(file));
    if (!roots.some((r) => folder === r || folder.startsWith(r + sep))) return undefined;
    // ponytail: when the file's entry last changed, which is when it came in unless it was touched since.
    return { real: realpathSync.native(file), at: lstatSync(file).ctimeMs };
  } catch {
    return undefined; // gone since it was listed
  }
}

/** A path the listing can hold: a file's own name, straight inside one of the library's folders. */
const LISTED = /^(?:footage|assets\/(?:pictures|music|fonts))\/([^/\\]+)$/;

/** `motion` saves a clip as `<name>-motion-N.mp4` when it isn't given an `out`. */
const MOTION = /-motion-\d+\.[^./]+$/i;

/**
 * Whether the render `name` is a finished video: any video the engine saved but what it
 * makes on the way to one, a draft, a look board or a motion clip (#570). A sound-only
 * `.m4a` isn't a video, so `renders` never finds it.
 * ponytail: by name, so a board or motion clip saved under an `out` the agent chose is listed.
 */
const isFinished = (name: string) => {
  const kind = renderKind(name);
  return !kind.draft && !kind.board && !MOTION.test(name);
};

/** The finished videos under a project's or a thread's folder, newest first. */
const finished = (dir: string) => renders(dir).filter((o) => isFinished(o.name));

/** "a, b and c" */
const and = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function files(ctx: Context & { home: string }) {
  const came = (p: WorkspaceProject) => cameIn(ctx.ws, p.id);
  const note = (p: WorkspaceProject, change: (m: Record<string, number>) => void) =>
    noteCameIn(ctx.ws, p.id, change);

  async function list(p: WorkspaceProject): Promise<Library> {
    const at = (what: string, key: string, value: string) =>
      `/api/projects/${enc(p.id)}/library/${what}?${key}=${enc(value)}`;
    const since = came(p);
    const lengths = lengthsIn(ctx.ws, p.id);
    const items = held(p.dir).map(async (i) => {
      const url = at("file", "path", i.path);
      const seen = i.kind === "footage" || i.kind === "pictures";
      const plays = i.kind === "footage" || i.kind === "music";
      const seconds = plays ? await lengths.of(i.real) : undefined;
      return {
        kind: i.kind,
        name: i.name,
        bytes: i.bytes,
        at: since[i.path] ?? i.at,
        url,
        // ffmpeg's still doesn't read a drawing, and the browser draws one at any size.
        ...(seen && { thumb: /\.svg$/i.test(i.name) ? url : at("thumb", "path", i.path) }),
        ...(seconds && { seconds }),
      };
    });
    const own = finished(p.dir);
    const listed = await Promise.all(items);
    lengths.keep();
    return {
      items: listed,
      finished: [
        ...own.map((o) => ({
          name: o.name,
          title: titleOf(o.name),
          url: at("video", "name", o.name),
          thumb: at("thumb", "video", o.name),
          at: o.at,
          bytes: o.bytes,
        })),
        // A full render made in a thread stays in the thread's folder. It's as finished as one in
        // the project's, so it's listed too, served by the thread's own routes. One copied to the
        // project's renders/ (#427) is listed once, as the project's.
        ...ctx.ws.threads(p.id).flatMap((t) =>
          finished(t.dir)
            .filter((o) => !own.some((c) => same(c, o)))
            .map((o) => ({
              name: `${t.id}/${o.name}`,
              title: titleOf(o.name),
              from: t.title,
              url: `/api/threads/${enc(t.id)}/output?name=${enc(o.name)}&v=${o.at}`,
              thumb: `/api/threads/${enc(t.id)}/still?file=${enc(o.name)}&t=0`,
              at: o.at,
              bytes: o.bytes,
            })),
        ),
      ].sort((a, b) => b.at - a.at),
    };
  }

  /**
   * The library file at `path`, as the listing gives it. Nothing the listing
   * wouldn't hold is served. It's checked on its own, so a page of pictures
   * doesn't list the whole library once for each.
   */
  function file(p: WorkspaceProject, path: string | null) {
    const name = path?.match(LISTED)?.[1];
    const found = name && !name.startsWith(".") && really(p.dir, rootsOf(p.dir), path as string);
    if (!found || !statSync(found.real, { throwIfNoEntry: false })?.isFile()) {
      throw new Refuse(404, "That file isn't in this project's Files.");
    }
    return { real: found.real, name };
  }

  /** A finished video's file, by its name in the listing. */
  function video(p: WorkspaceProject, name: string | null): string {
    if (!name || !isFinished(name) || !render(p.dir, name)) {
      throw new Refuse(404, "That video isn't in this project any more.");
    }
    return join(p.dir, name);
  }

  /**
   * Removes or renames a library file (#409). Only a file the listing holds,
   * straight inside the library's own folder: a link is removed or renamed
   * itself, never the file it points at. Refused while a video uses it.
   */
  async function change(
    p: WorkspaceProject,
    what: string,
    body: unknown,
  ): Promise<Record<string, never>> {
    const b = body as Partial<LibraryFile>;
    if (!existsSync(p.dir)) throw new Refuse(404, FOLDER_GONE);
    const kind = KINDS.find((k) => k === b.kind);
    const name = typeof b.name === "string" ? b.name : "";
    const path = kind ? `${folderOf(kind).split(sep).join("/")}/${name}` : null;
    file(p, path); // refuses anything the listing wouldn't hold
    ownFolder(p.dir, kind as LibraryKind, name);
    const here = join(p.dir, path as string);
    const threads = ctx.ws.threads(p.id).map((t) => t.dir);
    const doing = what === "remove" ? "removed" : "renamed";
    // A damaged video's clips can't be read, so any of them may be this file.
    const damaged = [p.dir, ...threads].filter((d) => existsSync(d)).flatMap(damagedVideos);
    if (damaged.length > 0) {
      const v = damaged.length === 1 ? "video" : "videos";
      throw new Refuse(
        409,
        `${name} can't be ${doing} while the ${v} ${and([...new Set(damaged)])} can't be read.`,
      );
    }
    // ponytail: no lock with an edit in another process, so one saved between the last check and the
    // change below can still name the file. The two run with no wait between; lock if that's seen.
    // Refused, never warned: each would stop working (#440), and the sentence says what to change.
    // Asked again after the wait for older versions: an edit here may have used the file in it.
    const inUse = await usedBy(p.dir, threads, path as string).catch((error) => {
      // With no git at all, it says what to install (#1361).
      if (!(error instanceof Told) || error instanceof NoGit) throw error;
      // Nobody can say an older version doesn't need it, so it stays (#1355).
      throw new Refuse(
        409,
        `${name} can't be ${doing} now: an older version may use it, and this project's versions can't be read. Run \`mockingbird doctor\` to see what's missing, then try again.`,
      );
    });
    const used = inUse ?? usedNow(p.dir, threads, path as string);
    file(p, path); // gone during that wait, in another page or by the user's own hand: said as not there
    if (used) {
      const { users, one, many } = used;
      const by = users.length === 1 ? `${one}${users[0]} uses` : `${many}${and(users)} use`;
      throw new Refuse(409, `${name} can't be ${doing} while ${by} it.`);
    }
    const at = came(p)[path as string] ?? lstatSync(here).ctimeMs;
    let to: string | false = false;
    if (what === "remove") remove(here, name);
    else {
      to = rename(here, name, b.to);
      if (!to) return {};
    }
    note(p, (m) => {
      delete m[path as string];
      if (to) m[`${dirname(path as string)}/${to}`] = at;
    });
    ctx.tell({ type: "library", project: p.id });
    return {};
  }

  return {
    change,

    async get(p: WorkspaceProject, what: string, req: Request, url: URL): Promise<Response> {
      const q = url.searchParams;
      if (!existsSync(p.dir)) throw new Refuse(404, FOLDER_GONE);
      if (what === "") return Response.json(await list(p));
      if (what === "file") {
        const found = file(p, q.get("path"));
        // No browser but Safari draws a HEIC, so its PNG is sent (#898).
        const drawn = isHeif(found.real)
          ? await seekable(found.real, ctx.home).catch(() => found.real)
          : found.real;
        return send(drawn, typeOf(drawn === found.real ? found.name : drawn), req);
      }
      if (what === "video") {
        const name = q.get("name");
        const path = video(p, name);
        return send(path, typeOf(path), req, saving(url, name as string));
      }
      // ponytail: the first frame, which is black when a clip fades in. Pick a later one if that's common.
      const jpg = await stillFrom(
        () =>
          q.has("video")
            ? realpathSync.native(video(p, q.get("video")))
            : file(p, q.get("path")).real,
        (real) => still(ctx.home, real, 0, 480),
      );
      if (!jpg) throw new Refuse(404, "There's no picture of that file.");
      return new Response(Bun.file(jpg), { headers: { "content-type": "image/jpeg" } });
    },

    /**
     * Brings files in, each on its own, so one that can't come in doesn't
     * lose the rest.
     */
    async add(p: WorkspaceProject, body: unknown): Promise<{ files: Imported[] }> {
      const { files: given, keep } = (body as Partial<ImportFiles> | null) ?? {};
      const paths = Array.isArray(given) && given.every((f) => typeof f === "string" && f !== "");
      if (!paths || given.length === 0) throw new Refuse(400, "Pick the files to add.");
      const uploads = join(ctx.home, "uploads");
      // A file a browser sent was put on this computer only to be brought in. In or refused,
      // the copy it was sent as isn't kept. Only that upload's own folder is removed.
      const drop = (source: string) => {
        const sent = resolve(source);
        const [folder, ...rest] = relative(uploads, sent).split(sep);
        if (isAbsolute(source) && sent.startsWith(uploads + sep) && folder && rest.length === 1) {
          try {
            rmSync(join(uploads, folder), { recursive: true, force: true });
          } catch {
            // The file is in or refused all the same. What's left is a copy in mockingbird's own folder.
          }
        }
      };
      if (!existsSync(p.dir)) {
        // A message still carries what it was asked to keep.
        if (!keep) for (const source of given as string[]) drop(source);
        throw new Refuse(404, FOLDER_GONE);
      }
      const had = new Set(library(p.dir).map((i) => i.path));
      const one = async (source: string): Promise<Imported> => {
        const name = basename(source);
        const fit = await takes(source);
        if ("error" in fit) return { file: source, error: fit.error };
        try {
          const done = await importFile(p.dir, source);
          const here = join(p.dir, done.path);
          if (fit.seen) seed(here, fit.seen);
          const already = had.has(done.path);
          const error = await unreadable(here, ctx.home);
          if (error) {
            if (!already) remove(here, basename(here));
            return { file: source, error };
          }
          had.add(done.path);
          if (!already) {
            note(p, (m) => {
              m[done.path.split(sep).join("/")] = Date.now();
            });
          }
          return {
            file: source,
            kind: done.kind,
            name: basename(done.path),
            ...(already && { already: true as const }),
          };
        } catch (error) {
          // A full disk or a folder that can't be written says so with a path, which the user isn't shown.
          console.error(`mockingbird: ${(error as Error).stack}`);
          return { file: source, error: `${name} couldn't be added to Files.` };
        }
      };
      const out: Imported[] = [];
      for (const source of given as string[]) {
        const got = await one(source);
        out.push(got);
        // A refused file a message still carries is kept for it.
        if (!(keep && "error" in got)) drop(source);
      }
      // A thread that has no link to a library folder yet gets one: it was started before the
      // folder was there, and an earlier try at linking it didn't work.
      const tops = new Set(
        out.flatMap((f) => ("kind" in f ? [f.kind === "footage" ? "footage" : "assets"] : [])),
      );
      const lacking = ctx.ws
        .threads(p.id)
        .some((t) => existsSync(t.dir) && [...tops].some((top) => !existsSync(join(t.dir, top))));
      if (lacking) linkThreads(p.dir);
      if (out.some((f) => "name" in f && !f.already)) ctx.tell({ type: "library", project: p.id });
      return { files: out };
    },
  };
}
