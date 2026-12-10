import { statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CAPTION_FONTS, libraryFonts } from "@mockingbird/captions";
import type { WorkspaceThread } from "@mockingbird/store";
import { CAPTIONS_Y, lengthOf, type Project, starts } from "@mockingbird/timeline";
import type { Timeline } from "@mockingbird/wire";
import { captioned } from "./words.ts";

/**
 * A thread's timeline as the page draws it, the address of a still from its
 * files, and the fonts its texts can be set in (#461).
 */

const cut = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const secs = (n: number) => String(Number(n.toFixed(3)));

/** A still's address for `path` (from `base`) at `t`, when its file is in the thread's folder. */
export const stillOf = (t: WorkspaceThread, base: string, path: string, at: number) => {
  const full = resolve(base, path);
  const rel = relative(t.dir, full);
  if (rel.startsWith("..") || isAbsolute(rel)) return;
  if (!statSync(full, { throwIfNoEntry: false })?.isFile()) return;
  const file = encodeURIComponent(rel.split(sep).join("/"));
  return `/api/threads/${encodeURIComponent(t.id)}/still?file=${file}&t=${secs(at)}`;
};

export function timeline(t: WorkspaceThread, name: string, file: string, p: Project): Timeline {
  const { at, length } = starts(p);
  const base = dirname(file);
  // Texts, inserts and sounds tied to a clip are timed from that clip's start.
  const origin = (clip?: string) => (clip === undefined ? 0 : (at.get(clip) ?? 0));
  return {
    name,
    length,
    clips: p.clips.map((c) => ({
      id: c.id,
      start: at.get(c.id) ?? 0,
      length: lengthOf(c),
      label: basename(c.path, extname(c.path)),
      still: stillOf(t, base, c.path, c.from),
      from: c.from,
      to: c.to,
      ...(c.speed !== undefined && c.speed !== 1 && { speed: c.speed }),
    })),
    texts: p.texts.map((x) => ({
      id: x.id,
      start: origin(x.clip) + x.from,
      length: x.to - x.from,
      label: cut(x.text),
      from: x.from,
      to: x.to,
      origin: origin(x.clip),
      text: x.text,
      y: x.y ?? CAPTIONS_Y,
      ...(x.x !== undefined && { x: x.x }),
      ...(x.size !== undefined && { size: x.size }),
      ...(x.font !== undefined && { font: x.font }),
    })),
    inserts: p.inserts.map((x) => ({
      id: x.id,
      start: origin(x.clip) + x.from,
      length: x.to - x.from,
      label: basename(x.path),
      from: x.from,
      to: x.to,
      origin: origin(x.clip),
      // A page is drawn by the motion tool, not read by ffmpeg.
      still: /\.html?$/i.test(x.path) ? undefined : stillOf(t, base, x.path, 0),
      // Where it sits in the picture, without the points a box that follows something has.
      ...(x.box && { box: { x: x.box.x, y: x.box.y, w: x.box.w, h: x.box.h } }),
      ...(x.box?.path && { follows: true as const }),
    })),
    sound: p.audio.map((s) => {
      const start = origin(s.clip) + s.at;
      return {
        id: s.id,
        start,
        // ponytail: a sound file's own length isn't read, so it's drawn to the video's end; probe it if the bars mislead.
        length: s.generator?.length ?? Math.max(0, length - start),
        label: s.path ? basename(s.path) : "music",
        from: s.at,
        origin: origin(s.clip),
      };
    }),
    ...captioned(p),
  };
}

/**
 * The fonts a text in the thread can be set in: the pinned families, then the
 * library's, each name once. The library is found from where a video's
 * project file sits, `videos/<name>/project.json`, as the edit tool's
 * `checkFonts` finds it, so what's offered is what a change takes.
 */
export function fontsOf(t: WorkspaceThread): string[] {
  const pinned = new Set(CAPTION_FONTS.map((f) => f.toLowerCase()));
  const own = libraryFonts(join(t.dir, "videos", "any", "project.json")).map((f) => f.name);
  return [...CAPTION_FONTS, ...new Set(own.filter((f) => !pinned.has(f.toLowerCase())))];
}
