import {
  accessSync,
  appendFileSync,
  closeSync,
  constants,
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  type Stats,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { read } from "@mockingbird/timeline/changes";

/**
 * What a version holds (#865, #988), in one place:
 * - the edit: every .json, .html, .css and .js outside `footage/`, `assets/` and `renders/`;
 * - the pictures and other files its pages show, and its LUTs, which `plays.ts` finds (#867);
 * - the source of what an agent made: any other file directly beside a video's project file, up
 *   to 5 MB, that isn't a link, media, a picture, a sound, a font or an export. The look's
 *   `.ts` is one, anywhere in the video's folder;
 * - never a hidden file, or anything in a hidden folder, however deep and whatever its type;
 * - never what's reached through a linked folder, whatever its type: it's kept somewhere else.
 *
 * git's exclude file says the first and the fourth. It can't say the second and the third (a
 * size, a neighbour, what a page names), so `pictures` and `sources` find those and a save adds
 * them by name. Nor the last: Git for Windows takes a
 * junction for a plain folder and walks in, so `linked` finds those.
 *
 * A source leaves the versions, never the disk: neither going back nor keeping takes one away,
 * so a thread that hasn't got one the project has changes nothing by it (#988).
 */

const HIDDEN = `# Nothing hidden: a name starting with a dot, or anything in a folder named so.
.*
`;

export const EXCLUDE = `# Written by mockingbird: version the edit (project files, pages, styles), never footage, assets or renders.
*
!*/
!*.json
!*.html
!*.css
!*.js
/footage/
/assets/
/renders/
${HIDDEN}`;

/** The most bytes a source can have: past it, it's data or a big scene, not something typed. */
export const MOST = 5 << 20;

/** Whether `name`, a path from the project's top, is a hidden file or in a hidden folder. */
export const hidden = (name: string) => name.split("/").some((part) => part.startsWith("."));

/** Whether `name` is of the edit's own types, which git's exclude file lets in. */
export const isEdit = (name: string) => /\.(json|html|css|js)$/.test(name);

/** Video, sound, pictures and fonts, what `export`, `render` and `color_lut` write, and files something is still writing. */
const NOT_SOURCE = new RegExp(
  `\\.(${[
    "mp4|mov|m4v|mkv|webm|avi|mpe?g|m2ts|mxf|wmv|flv|3gp|ogv|vob|y4m|yuv|braw|r3d",
    "mp3|wav|m4a|aac|flac|ogg|oga|opus|aif|aiff|aifc|wma|caf|midi?|ac3|pcm",
    "png|apng|jpe?g|jfif|webp|gif|svg|hei[cf]|avif|jxl|tiff?|bmp|ico|psd|exr|hdr|dpx|tga|dng|cr[23]|nef|arw",
    "ttf|otf|ttc|woff2?|eot",
    "fcpxml|fcpxmld|otio|otioz|otiod|edl|srt|vtt|ass|cube|3dl|cdl",
    "tmp|part",
  ].join("|")})$`,
  "i",
);

/** Whether a `.ts` or `.mts` file is a video's transport stream, not TypeScript: its packets each start with 0x47. */
function isStream(path: string): boolean {
  if (!/\.m?ts$/i.test(path)) return false;
  const start = Buffer.alloc(200);
  const fd = openSync(path, "r");
  try {
    readSync(fd, start, 0, start.length, 0);
  } finally {
    closeSync(fd);
  }
  return [188, 192].some((size) => {
    const at = size - 188;
    return start[at] === 0x47 && start[at + size] === 0x47;
  });
}

/** What's on disk at `path`, a link as itself; nothing too when a file is where one of its folders was. */
export function on(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return;
  }
}

/**
 * Says which linked folder a file in the project at `top`, named from there, is reached through,
 * if any: a symlink, or a junction on Windows. A folder git lists as one, ending in `/`, can be
 * the link itself. Each folder is looked at once.
 */
export function linked(top: string): (name: string) => string | undefined {
  const seen = new Map<string, string | undefined>([[".", undefined]]);
  const over = (folder: string): string | undefined => {
    if (!seen.has(folder)) {
      const link = on(join(top, folder))?.isSymbolicLink() ? folder : undefined;
      seen.set(folder, over(dirname(folder)) ?? link);
    }
    return seen.get(folder);
  };
  return (name) => over(name.endsWith("/") ? name.slice(0, -1) : dirname(name));
}

/**
 * The linked folders in the project or thread at `top`, by name from there, that git may walk
 * into: not a hidden one, nor one in the library or renders, which no version holds. Read from
 * the disk, since git on Windows says nothing of a junction.
 */
export function linkedFolders(top: string, folder = ""): string[] {
  return entries(join(top, folder)).flatMap((e) => {
    if (e.isFile() || hidden(e.name) || (!folder && LIBRARY.has(e.name))) return [];
    const name = folder ? `${folder}/${e.name}` : e.name;
    const s = on(join(top, name));
    if (s?.isDirectory()) return linkedFolders(top, name);
    if (!s?.isSymbolicLink()) return [];
    try {
      return statSync(join(top, name)).isDirectory() ? [name] : [];
    } catch {
      return []; // it leads nowhere, so git can't walk in
    }
  });
}

/** Whether a version can hold the file at `path`: regular, not a link, small and readable. */
export function fits(path: string): boolean {
  try {
    const s = lstatSync(path);
    if (!s.isFile() || s.size > MOST) return false;
    accessSync(path, constants.R_OK); // one that can't be read would stop the whole save
    return true;
  } catch {
    return false;
  }
}

/** Whether the file at `path` can be a source: it fits, and is of no other kind. */
const isSource = (path: string) => !NOT_SOURCE.test(path) && fits(path) && !isStream(path);

const entries = (dir: string, unread?: () => void): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    unread?.();
    return [];
  }
};

export const projectIn = (path: string) => {
  try {
    return read(readFileSync(path, "utf8"));
  } catch {
    return;
  }
};

/** What the top of a project holds that no version does. */
const LIBRARY = new Set(["footage", "assets", "renders"]);

/**
 * The video a file is part of, by its name from the project's top: `videos/<name>/` is one, since
 * a video's project file and its pages belong together, and everything outside those is one more,
 * named "" (#987).
 */
export const videoOf = (name: string) => /^videos\/[^/]+(?=\/)/.exec(name)?.[0] ?? "";

/** Whether `name`, a path from the project's top, is in its library or renders. */
export const isLibrary = (name: string) => LIBRARY.has(name.split("/")[0] ?? "");

/**
 * The project files, data and pages in the project or thread at `top` a version holds, by name
 * from there: where `plays` starts. Read from the disk: Review asks on every look, and a git run
 * is what makes that slow (#619).
 */
export function starts(top: string, folder = ""): string[] {
  return entries(join(top, folder)).flatMap((e) => {
    if (hidden(e.name) || (!folder && LIBRARY.has(e.name))) return [];
    const name = folder ? `${folder}/${e.name}` : e.name;
    // Asked of the disk, since a junction can be listed as a plain folder.
    if (on(join(top, name))?.isDirectory()) return starts(top, name);
    return /\.(json|html)$/.test(name) ? [name] : [];
  });
}

/**
 * The name from the project's top of the look `look`, as a project file in the folder `folder`
 * ("" for the top) names it, or undefined where no version can hold it: outside that folder,
 * hidden, a link or through one, or in the project's library or renders.
 */
export function lookName(top: string, folder: string, look: string): string | undefined {
  const from = join(top, folder);
  const at = relative(from, resolve(from, look)).split(sep);
  // `..` starts with a dot too, and another drive's path comes back whole.
  if (!at[0] || at.some((p) => p.startsWith(".")) || isAbsolute(at.join(sep))) return;
  if (!folder && LIBRARY.has(at[0])) return;
  const steps = at.map((_, i) => join(from, ...at.slice(0, i + 1)));
  if (steps.some((d) => on(d)?.isSymbolicLink())) return;
  return [folder, ...at].filter(Boolean).join("/");
}

/**
 * The sources in the project or thread at `top`: beside a project file at its top or in
 * `videos/<name>/`, where the workspace looks for videos. Folders in those aren't read, so a
 * build folder stays out. The one path taken from a project file is its look's, and only
 * inside that video's folder, so none can name a file elsewhere (`lookName`).
 */
export const sources = (top: string) => beside(top).filter((name) => isSource(join(top, name)));

/** Folders that tools fill, which nobody typed. */
const BUILT = /^(node_modules|target|build|dist|venv|__pycache__)$/;
/** Those of them that never hold anything else. An agent can put a finished sound in its `build`. */
const TOOLS = /^(node_modules|venv|__pycache__)$/;

/**
 * Those that would be sources but for their size (#1070): no version holds one, so nothing brings
 * it to the project. In a video's folder, however deep, whatever its project file says.
 */
export const tooBig = (top: string) =>
  [...new Set([...beside(top), ...within(top, "videos", BUILT)])].filter((name) => {
    const [path, s] = [join(top, name), on(join(top, name))];
    return !!s?.isFile() && s.size > MOST && !NOT_SOURCE.test(path) && !isStream(path);
  });

/** Every file in `folder` and below, but the edit's own types and what's hidden, linked or in a folder that `skip` names. */
function within(top: string, folder: string, skip: RegExp, unread?: () => void): string[] {
  return entries(join(top, folder), unread).flatMap((e) => {
    if (hidden(e.name) || skip.test(e.name)) return [];
    const name = folder ? `${folder}/${e.name}` : e.name;
    if (on(join(top, name))?.isDirectory()) return within(top, name, skip, unread);
    return isEdit(name) && !isLibrary(name) ? [] : [name];
  });
}

/** The same of all of the thread at `top`, but for empty files. `unread` hears of a folder that can't be read. */
export const allIn = (top: string, unread: () => void) =>
  within(top, "", TOOLS, unread).filter((name) => {
    const s = on(join(top, name));
    return !!s?.isFile() && s.size > 0;
  });

/** Every file where a source can be, but the edit's own types. */
function beside(top: string): string[] {
  const inVideos = on(join(top, "videos"))?.isDirectory()
    ? entries(join(top, "videos")).filter((e) => e.isDirectory() && !hidden(e.name))
    : [];
  const all = ["", ...inVideos.map((e) => `videos/${e.name}`)].flatMap((folder) => {
    const files = entries(join(top, folder)).filter((e) => !hidden(e.name) && !e.isDirectory());
    const projects = files
      .filter((e) => e.name.endsWith(".json"))
      .flatMap((e) => projectIn(join(top, folder, e.name)) ?? []);
    if (!projects.length) return [];
    const looks = projects.flatMap((p) => {
      const file = p.look?.file;
      return typeof file === "string" ? (lookName(top, folder, file) ?? []) : [];
    });
    return [...files.map((e) => (folder ? `${folder}/${e.name}` : e.name)), ...looks];
  });
  return [...new Set(all)].filter((name) => !isEdit(name));
}

/**
 * Of `tracked`, what the latest version holds, the files the next one mustn't: hidden ones from
 * before that was a rule, and a source on disk that no longer fits: grown past the limit, become
 * a link, or not to be read. They leave the versions, never the disk.
 */
export const leaving = (top: string, tracked: string[]): string[] =>
  tracked.filter((name) => {
    if (hidden(name)) return true;
    if (isEdit(name)) return false;
    const s = on(join(top, name));
    return !!s && !s.isDirectory() && !fits(join(top, name));
  });

/** The project's own folder, for the thread at `top`; undefined for a project itself. Read from the disk. */
export function mainOf(top: string): string | undefined {
  try {
    const own = gitFolder(top);
    return dirname(resolve(own, readFileSync(join(own, "commondir"), "utf8").trim()));
  } catch {
    return;
  }
}

/** The folder git keeps the project or thread at `top` in. A thread's `.git` is a file that says where it is. */
export function gitFolder(top: string): string {
  const dir = join(top, ".git");
  if (!lstatSync(dir).isFile()) return dir;
  return resolve(
    top,
    readFileSync(dir, "utf8")
      .replace(/^gitdir: /, "")
      .trim(),
  );
}

/**
 * Adds the rule for hidden files to a project made before it was one. Only added to: the
 * lines already there stay, any the user wrote among them.
 */
export function hideHidden(top: string): void {
  const own = gitFolder(top);
  const common = join(own, "commondir");
  const dir = existsSync(common) ? resolve(own, readFileSync(common, "utf8").trim()) : own;
  const file = join(dir, "info", "exclude");
  const had = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^\.\*\r?$/m.test(had)) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${had && !had.endsWith("\n") ? "\n" : ""}${HIDDEN}`);
}
