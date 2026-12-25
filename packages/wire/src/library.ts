/**
 * A project's library (#392): its footage, pictures, music and fonts, and its
 * finished videos. Every address is a path on
 * this server, ready to be an `<img>`, `<video>` or `<audio>` source. Times
 * are ms since the epoch.
 */
export type Library = { items: LibraryItem[]; finished: FinishedVideo[] };

export type LibraryKind = "footage" | "pictures" | "music" | "fonts";

/** One file in the library. `name` is its file name, which no other file of its kind has. */
export type LibraryItem = {
  kind: LibraryKind;
  name: string;
  bytes: number;
  /** When it came in. */
  at: number;
  /** The file itself, served with Range. */
  url: string;
  /** A small picture of it. Footage and pictures have one, and it can still fail to load. */
  thumb?: string;
  /** How long footage or music plays, when ffprobe can tell. */
  seconds?: number;
};

const TYPES: Record<LibraryKind, string[]> = {
  footage: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mts"],
  music: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "aiff"],
  pictures: ["png", "jpg", "jpeg", "webp", "gif", "svg", "heic", "heif", "avif", "tiff"],
  fonts: ["ttf", "otf", "woff", "woff2"],
};

/** What a file is, by its name's ending. A sound is music unless it's brought in as footage. */
export function kindOf(name: string): LibraryKind | undefined {
  const ext = name.match(/[^/\\]\.([^./\\]+)$/)?.[1]?.toLowerCase() ?? "";
  return (Object.keys(TYPES) as LibraryKind[]).find((k) => TYPES[k].includes(ext));
}

/**
 * A full render in the project's folder or in one of its threads', newest
 * first. `name` is for keys. `title` is the video it's of, or its file name.
 * `from` is the title of the thread it was made in, when it's in a thread's.
 */
export type FinishedVideo = {
  name: string;
  title: string;
  from?: string;
  url: string;
  thumb: string;
  at: number;
  bytes: number;
};

/**
 * A library file to remove or rename, by its kind and name as listed.
 * `to` is the new name; the file keeps its old ending if `to` hasn't it.
 */
export type LibraryFile = { kind: LibraryKind; name: string; to?: string };

/**
 * Files to bring into the library, each by its full path on this computer.
 * `keep`: a file sent from a browser that's refused stays, for the message it's attached to.
 */
export type ImportFiles = { files: string[]; keep?: boolean };

/**
 * What became of each file, in the order asked. One that can't come in has
 * `error`, a sentence for the user that names it, and the others still come
 * in. `already` means the library held the same file, so nothing was copied.
 */
export type Imported =
  | { file: string; kind: LibraryKind; name: string; already?: true }
  | { file: string; error: string };
