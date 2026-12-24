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
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { read } from "@mockingbird/timeline/changes";

/**
 * What a version holds (#865, #988), in one place:
 * - the edit: every .json, .html, .css and .js outside `footage/`, `assets/` and `renders/`;
 * - the source of what an agent made: any other file directly beside a video's project file, up
 *   to 5 MB, that isn't a link, media, a picture, a sound or a font. The look's `.ts` is one.
 * - never a hidden file, or anything in a hidden folder, however deep and whatever its type.
 *
 * git's exclude file says the first and the last. It can't say the second (a size, a neighbour),
 * so `sources` finds those and a save adds them by name.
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
const MOST = 5 << 20;

/** Whether `name`, a path from the project's top, is a hidden file or in a hidden folder. */
export const hidden = (name: string) => name.split("/").some((part) => part.startsWith("."));

/** Whether `name` is of the edit's own types, which git's exclude file lets in. */
export const isEdit = (name: string) => /\.(json|html|css|js)$/.test(name);

/** Video, sound, pictures and fonts, and files something is still writing. */
const NOT_SOURCE = new RegExp(
  `\\.(${[
    "mp4|mov|m4v|mkv|webm|avi|mpe?g|m2ts|mxf|wmv|flv|3gp|ogv|vob|y4m|yuv|braw|r3d",
    "mp3|wav|m4a|aac|flac|ogg|oga|opus|aif|aiff|aifc|wma|caf|midi?|ac3|pcm",
    "png|apng|jpe?g|jfif|webp|gif|svg|hei[cf]|avif|jxl|tiff?|bmp|ico|psd|exr|hdr|dpx|tga|dng|cr[23]|nef|arw",
    "ttf|otf|ttc|woff2?|eot",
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

/** Whether the file at `path` can be a source: regular, not a link, small, readable and of no other kind. */
function isSource(path: string): boolean {
  if (NOT_SOURCE.test(path)) return false;
  try {
    const s = lstatSync(path);
    if (!s.isFile() || s.size > MOST) return false;
    accessSync(path, constants.R_OK); // one that can't be read would stop the whole save
    return !isStream(path);
  } catch {
    return false;
  }
}

const entries = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

const isProject = (path: string) => {
  try {
    return !!read(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
};

/**
 * The sources in the project or thread at `top`: beside a project file at its top or in
 * `videos/<name>/`, where the workspace looks for videos. Folders in those aren't read, so a
 * build folder stays out, and no path is taken from a project file, so none can name a file
 * elsewhere.
 */
export function sources(top: string): string[] {
  const inVideos = lstatSync(join(top, "videos"), { throwIfNoEntry: false })?.isDirectory()
    ? entries(join(top, "videos")).filter((e) => e.isDirectory() && !hidden(e.name))
    : [];
  return ["", ...inVideos.map((e) => `videos/${e.name}/`)].flatMap((folder) => {
    const files = entries(join(top, folder)).filter((e) => !hidden(e.name));
    const found = files
      .filter((e) => e.isFile() && !isEdit(e.name) && isSource(join(top, folder, e.name)))
      .map((e) => folder + e.name);
    const beside = () =>
      files.some((e) => e.name.endsWith(".json") && isProject(join(top, folder, e.name)));
    return found.length && beside() ? found : [];
  });
}

/**
 * Of `tracked`, what the latest version holds, the files the next one mustn't: hidden ones from
 * before that was a rule, and a source that has grown past the limit or become a link. They
 * leave the versions, never the disk.
 */
export const leaving = (top: string, tracked: string[]): string[] =>
  tracked.filter((name) => {
    if (hidden(name)) return true;
    if (isEdit(name)) return false;
    const s = lstatSync(join(top, name), { throwIfNoEntry: false });
    return !!s && (s.isSymbolicLink() || (s.isFile() && s.size > MOST));
  });

/**
 * Adds the rule for hidden files to a project made before it was one. Only added to: the
 * lines already there stay, any the user wrote among them. A thread's `.git` is a file that
 * says where the project's is.
 */
export function hideHidden(top: string): void {
  let dir = join(top, ".git");
  if (lstatSync(dir).isFile()) {
    const own = resolve(
      top,
      readFileSync(dir, "utf8")
        .replace(/^gitdir: /, "")
        .trim(),
    );
    dir = resolve(own, readFileSync(join(own, "commondir"), "utf8").trim());
  }
  const file = join(dir, "info", "exclude");
  const had = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^\.\*\r?$/m.test(had)) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${had && !had.endsWith("\n") ? "\n" : ""}${HIDDEN}`);
}
