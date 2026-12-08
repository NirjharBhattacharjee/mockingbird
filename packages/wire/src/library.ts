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
};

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

/** Files to bring into the library, each by its full path on this computer. */
export type ImportFiles = { files: string[] };

/**
 * What became of each file, in the order asked. One that can't come in has
 * `error`, a sentence for the user that names it, and the others still come
 * in. `already` means the library held the same file, so nothing was copied.
 */
export type Imported =
  | { file: string; kind: LibraryKind; name: string; already?: true }
  | { file: string; error: string };
