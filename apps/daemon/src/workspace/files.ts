import { existsSync, lstatSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { WorkspaceProject } from "@mockingbird/store";
import type { Imported, ImportFiles, Library, LibraryFile, LibraryKind } from "@mockingbird/wire";
import { DRAFT } from "../runtime.ts";
import { ownFolder, remove, rename } from "./change-file.ts";
import { folderOf, importFile, KINDS, kindOf, library, linkThreads } from "./library.ts";
import { type Probed, read, seed } from "./probe.ts";
import { damagedVideos, FOLDER_GONE } from "./projects.ts";
import { kindOf as renderKind, render, renders, same, saving, send, titleOf } from "./renders.ts";
import { type Context, Refuse } from "./runs.ts";
import { still } from "./stills.ts";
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

/**
 * Whether the render `name` is a finished video: one `render` saved as a full render
 * (`-render-N`), or a copy of one in the project's `renders/` (#427). A look board, a motion
 * clip, a draft or any other video the folder holds isn't (#570).
 * ponytail: by name, so a full render saved under an `out` the agent chose isn't listed.
 */
const isFinished = (name: string, project: boolean) =>
  !DRAFT.test(name) && (!!renderKind(name).final || (project && /^renders\/[^/]+$/.test(name)));

/** The finished videos under a project's folder (`project`) or a thread's, newest first. */
const finished = (dir: string, project = false) =>
  renders(dir).filter((o) => isFinished(o.name, project));

/** "a, b and c" */
const and = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function files(ctx: Context & { home: string }) {
  /**
   * When each library file came in, by its path, as the server saw it (#570): a rename keeps it.
   * A file brought in some other way goes by when its entry last changed.
   */
  const key = (p: WorkspaceProject) => `library-at:${p.id}`;
  const cameIn = (p: WorkspaceProject): Record<string, number> => {
    try {
      return JSON.parse(ctx.ws.setting(key(p)) ?? "{}");
    } catch {
      return {};
    }
  };
  const noteCameIn = (p: WorkspaceProject, change: (m: Record<string, number>) => void) => {
    const m = cameIn(p);
    change(m);
    ctx.ws.setSetting(key(p), JSON.stringify(m));
  };

  async function list(p: WorkspaceProject): Promise<Library> {
    const at = (what: string, key: string, value: string) =>
      `/api/projects/${enc(p.id)}/library/${what}?${key}=${enc(value)}`;
    const came = cameIn(p);
    const items = held(p.dir).map(async (i) => {
      const url = at("file", "path", i.path);
      const seen = i.kind === "footage" || i.kind === "pictures";
      const plays = i.kind === "footage" || i.kind === "music";
      const seconds = plays ? (await read(i.real))?.seconds : undefined;
      return {
        kind: i.kind,
        name: i.name,
        bytes: i.bytes,
        at: came[i.path] ?? i.at,
        url,
        // ffmpeg's still doesn't read a drawing, and the browser draws one at any size.
        ...(seen && { thumb: /\.svg$/i.test(i.name) ? url : at("thumb", "path", i.path) }),
        ...(seconds && { seconds }),
      };
    });
    const own = finished(p.dir, true);
    return {
      items: await Promise.all(items),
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
              url: `/api/threads/${enc(t.id)}/output?name=${enc(o.name)}`,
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
      throw new Refuse(404, "That file isn't in this project's library.");
    }
    return { real: found.real, name };
  }

  /** A finished video's file, by its name in the listing. */
  function video(p: WorkspaceProject, name: string | null): string {
    if (!name || !isFinished(name, true) || !render(p.dir, name)) {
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
    const used =
      (await usedBy(p.dir, threads, path as string)) ?? usedNow(p.dir, threads, path as string);
    file(p, path); // gone during that wait, in another page or by the user's own hand: said as not there
    if (used) {
      const { users, one, many } = used;
      const by = users.length === 1 ? `${one}${users[0]} uses` : `${many}${and(users)} use`;
      throw new Refuse(409, `${name} can't be ${doing} while ${by} it.`);
    }
    const at = cameIn(p)[path as string] ?? lstatSync(here).ctimeMs;
    let to: string | false = false;
    if (what === "remove") remove(here, name);
    else {
      to = rename(here, name, b.to);
      if (!to) return {};
    }
    noteCameIn(p, (m) => {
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
        return send(found.real, typeOf(found.name), req);
      }
      if (what === "video") {
        const name = q.get("name");
        const path = video(p, name);
        return send(path, typeOf(path), req, saving(url, name as string));
      }
      const real = q.has("video")
        ? realpathSync.native(video(p, q.get("video")))
        : file(p, q.get("path")).real;
      // ponytail: the first frame, which is black when a clip fades in. Pick a later one if that's common.
      const jpg = await still(ctx.home, real, 0, 480);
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
        const stat = isAbsolute(source) ? statSync(source, { throwIfNoEntry: false }) : undefined;
        if (!stat?.isFile()) {
          return { file: source, error: `${name} isn't a file on this computer.` };
        }
        const kind = kindOf(source);
        if (!kind) {
          return {
            file: source,
            error: `mockingbird can't use ${name}. It takes video, sound, pictures and fonts.`,
          };
        }
        if (stat.size === 0)
          return { file: source, error: `${name} is empty, so it wasn't added.` };
        // Without ffprobe a file is let in unread: degrade, don't break.
        let seen: Probed;
        if (kind === "footage" && Bun.which("ffprobe")) {
          seen = await read(source);
          if (!seen?.streams) {
            return {
              file: source,
              error: `mockingbird can't read ${name} as a video. It may be damaged, or not a video.`,
            };
          }
        }
        try {
          const done = await importFile(p.dir, source);
          if (seen) seed(join(p.dir, done.path), seen);
          const already = had.has(done.path);
          had.add(done.path);
          if (!already) noteCameIn(p, (m) => void (m[done.path.split(sep).join("/")] = Date.now()));
          return {
            file: source,
            kind: done.kind,
            name: basename(done.path),
            ...(already && { already: true as const }),
          };
        } catch (error) {
          // A full disk or a folder that can't be written says so with a path, which the user isn't shown.
          console.error(`mockingbird: ${(error as Error).stack}`);
          return { file: source, error: `${name} couldn't be added to the library.` };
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
