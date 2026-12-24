import { Database } from "bun:sqlite";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { openWorkspace } from "@mockingbird/store";
import { CAPS } from "./install/cache.ts";
import { MODNET_FILE } from "./install/download.ts";
import { FONT_FILES } from "./install/fonts.ts";
import { gb } from "./install/models-command.ts";

/**
 * What in `~/.mockingbird` `mockingbird uninstall` may delete (#855). It's a
 * list of what may go, so a file nobody thought of is kept and named.
 */

/** What a file browser leaves in a folder it showed. */
const LITTER = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

const names = (list: string[]) => {
  const known = new Set(list);
  // A half-finished download is `<file>.<checksum>.part`, or an older `<file>.part`.
  return (name: string) => known.has(name.replace(/(\.[0-9a-f]{12})?\.part$/, ""));
};
/** whisper.cpp's own models, which `models pull` fetches by name. Any other is the user's. */
const WHISPER =
  /^ggml-(tiny|base|small|medium|large(-v[123](-turbo)?)?)(\.en)?(-q\d_\d)?\.bin(\.[0-9a-f]{12})?(\.part)?$/;
const others = names(["silero_vad.onnx", MODNET_FILE.file]);

/** The folders whose entries are the engine's when they pass, since it fetches or makes them again. */
const FOLDERS: Record<string, (name: string) => boolean> = {
  bin: (n) =>
    /^(bun-|chrome-headless-shell-|whisper-cpp-|whisper-bin-|\.(chrome|whisper)-pull\.lock)/.test(
      n,
    ) || /^mockingbird\.(app|cmd)$/.test(n),
  cache: names([...Object.keys(CAPS), "frames", "stills", "words"]),
  fonts: names(["licences", ...FONT_FILES.map((f) => f.file)]),
  logs: (n) => /\.log$/.test(n) || n === "install-progress",
  "luts-pending": (n) => /^match-[0-9a-f]{12}\.cube/.test(n),
  models: (n) => WHISPER.test(n) || others(n),
};

/** The user's own: what one is called, and how many levels down each is. */
const THEIRS: Record<string, [one: string, many: string, depth: number]> = {
  threads: ["thread, with its edit and renders", "threads, with their edits and renders", 2],
  uploads: ["uploaded file", "uploaded files", 1],
  "fonts/user": ["font of yours", "fonts of yours", 1],
  luts: ["LUT of yours", "LUTs of yours", 1],
  recordings: ["recording", "recordings", 1],
  calibration: ["voice sample from dictation", "voice samples from dictation", 1],
};

/** Something that stays: `paths` is the file or folder, then any that belong to it. */
export type Kept = { what: string; paths: [string, ...string[]] };

export type Home = {
  /** Fetched or made again by the engine, `data.db` last. */
  ours: string[];
  /** The user's work, deleted only on a clear yes to that. */
  theirs: Kept[];
  /** Links, projects and files nobody thought of: never deleted. */
  other: Kept[];
};

const isLink = (path: string) => lstatSync(path).isSymbolicLink();
const isFolder = (path: string) => lstatSync(path).isDirectory();
const entries = (dir: string) => readdirSync(dir).filter((n) => !LITTER.test(n));
const within = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);

function count(dir: string, depth: number): number {
  if (depth === 0) return 1;
  if (!isFolder(dir)) return 0;
  return entries(dir).reduce((n, name) => n + count(join(dir, name), depth - 1), 0);
}

const plural = (n: number, one: string, many: string) =>
  n ? `${n} ${n === 1 ? one : many}` : many;

/** How many conversations `workspace.db` holds, and every project's folder; none when it can't be read. */
function workspace(file: string): { conversations?: number; projects: string[] } {
  if (!existsSync(file)) return { projects: [] };
  try {
    const ws = openWorkspace(file);
    try {
      return {
        conversations: ws.threads().length,
        projects: ws.projects(true).flatMap((p) => {
          try {
            return [realpathSync.native(p.dir)];
          } catch {
            return []; // gone, or on a drive that isn't plugged in
          }
        }),
      };
    } finally {
      ws.close();
    }
  } catch {
    return { projects: [] };
  }
}

/** Sorts everything in `mb`, the real `~/.mockingbird`, into what may go and what stays. */
export function sortHome(mb: string): Home {
  const home: Home = { ours: [], theirs: [], other: [] };
  if (!existsSync(mb)) return home;
  const { conversations, projects } = workspace(join(mb, "workspace.db"));
  const base = realpathSync.native(mb);
  const inside = projects.filter((p) => p !== base && within(p, base));

  /** Whether `path` must stay whatever it's called: a link, or part of a project. */
  const stays = (path: string, whole: boolean): boolean => {
    const at = join(base, relative(mb, path));
    const project = inside.some((p) => within(at, p) || (whole && within(p, at)));
    if (!project && !isLink(path)) return false;
    home.other.push({ what: project ? "a project" : "a link", paths: [path] });
    return true;
  };
  const mine = (path: string, key: string) => {
    const [one, many, depth] = THEIRS[key] as [string, string, number];
    if (isFolder(path) && !entries(path).length) {
      home.ours.push(...readdirSync(path).map((n) => join(path, n)));
      return;
    }
    home.theirs.push({ what: plural(count(path, depth), one, many), paths: [path] });
  };

  const data: string[] = [];
  for (const name of readdirSync(mb)) {
    const path = join(mb, name);
    const known = Object.hasOwn(FOLDERS, name) ? FOLDERS[name] : undefined;
    if (LITTER.test(name)) home.ours.push(path);
    else if (stays(path, !known)) continue;
    else if (known && isFolder(path)) {
      for (const child of readdirSync(path)) {
        const at = join(path, child);
        if (LITTER.test(child)) home.ours.push(at);
        else if (stays(at, true)) continue;
        else if (known(child)) home.ours.push(at);
        else if (`${name}/${child}` === "fonts/user") mine(at, "fonts/user");
        else if (name === "models" && /^ggml-.*\.bin$/.test(child))
          home.theirs.push({ what: "a speech model of yours", paths: [at] });
        else home.other.push({ what: "not mockingbird's", paths: [at] });
      }
    } else if (Object.hasOwn(THEIRS, name)) mine(path, name);
    else if (/^data\.db(-wal|-shm)?$/.test(name)) data.push(path);
    else if (name === "workspace.db") {
      const beside = [`${path}-wal`, `${path}-shm`].filter(existsSync);
      const what =
        conversations === undefined
          ? "your conversations and projects list, which couldn't be read"
          : `${conversations} conversation${conversations === 1 ? "" : "s"}, and the list of your projects`;
      home.theirs.push({ what, paths: [path, ...beside] });
    } else if (/^workspace\.db-(wal|shm)$/.test(name) && existsSync(join(mb, "workspace.db"))) {
      // Listed with it, above.
    } else if (name === "dictionary.txt.imported")
      home.theirs.push({ what: "the word list you wrote for dictation", paths: [path] });
    else home.other.push({ what: "not mockingbird's", paths: [path] });
  }
  home.ours.push(...data.sort());
  return home;
}

/** The folders `sortHome` looks in, deepest first: each goes once nothing is left in it. */
export const homeFolders = (mb: string) => [
  ...[...Object.keys(THEIRS), ...Object.keys(FOLDERS)].map((name) => join(mb, name)),
  mb,
];

/**
 * Whether a workspace is open on `mb`: it, or the desktop app's, holds
 * `workspace.db` for as long as it runs, and SQLite gives an exclusive lock
 * only when nobody else has the file open. That works on every system.
 */
export function workspaceOpen(mb: string): boolean {
  const file = join(mb, "workspace.db");
  if (!existsSync(file)) return false;
  let db: Database | undefined;
  try {
    db = new Database(file, { readwrite: true, create: false });
    // Long enough for a command that opens it and is done.
    db.run("PRAGMA busy_timeout = 1000");
    db.run("PRAGMA locking_mode = EXCLUSIVE");
    db.run("BEGIN EXCLUSIVE");
    db.run("COMMIT");
    return false;
  } catch (error) {
    // Anything else (not a database, no permission) doesn't say it's open.
    return `${(error as { code?: string }).code}`.startsWith("SQLITE_BUSY");
  } finally {
    db?.close();
  }
}

/** The bytes in a file or folder, following no link; what can't be read counts as none. */
export function bytes(path: string): number {
  try {
    const s = lstatSync(path);
    if (!s.isDirectory()) return s.size;
    return readdirSync(path).reduce((n, name) => n + bytes(join(path, name)), 0);
  } catch {
    return 0;
  }
}

/** `paths`' size for a person: `4 KB`, `12 MB`, `1.1 GB`. */
export function sizeOf(...paths: string[]): string {
  const n = paths.reduce((sum, p) => sum + bytes(p), 0);
  if (n >= 1e9) return gb(n);
  return n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.ceil(n / 1e3)} KB`;
}

/**
 * Writes `text` to `path`, or to `stem-2.txt`, `stem-3.txt`… when that name
 * is taken, and reads it back; where it is. One that already says the same,
 * from a run that was stopped, is used as it is.
 */
export function saveCopy(path: string, text: string): string {
  let to = path;
  for (let n = 2; existsSync(to); n++) {
    if (statSync(to).isFile() && readFileSync(to, "utf8") === text) return to;
    to = path.replace(/\.txt$/, `-${n}.txt`);
  }
  const file = openSync(to, "wx");
  try {
    try {
      writeFileSync(file, text);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    if (readFileSync(to, "utf8") !== text) throw new Error(`${to} didn't read back as written`);
  } catch (error) {
    rmSync(to, { force: true });
    throw error;
  }
  return to;
}
