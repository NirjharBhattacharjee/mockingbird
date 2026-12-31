import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CAPTION_FONTS, findFont, libraryFonts } from "@mockingbird/captions";
import type { WorkspaceThread } from "@mockingbird/store";
import { CAPTIONS_Y, compile, lengthOf, type Project, starts } from "@mockingbird/timeline";
import { mainGrade } from "@mockingbird/timeline/changes";
import type { Timeline } from "@mockingbird/wire";
import { probe } from "../inspect/probe.ts";
import { keptMask, type Mask } from "../render/mask-still.ts";
import { onClips, place } from "../render/place.ts";
import { isThere, share } from "../runtime.ts";
import { lutMarks, lutsGoneFrom } from "./gone.ts";
import { gradeOf } from "./grade.ts";
import { canSound } from "./waves.ts";
import { captioned } from "./words.ts";

/**
 * A thread's timeline as the page draws it, the address of a still or a sound wave
 * from its files, and the fonts its texts can be set in (#461).
 */

const cut = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const secs = (n: number) => String(Number(n.toFixed(3)));

/** Signs a still's or a wave's address for a file outside the thread's folder; new each start, like the token. */
const KEY = randomBytes(32);
const sign = (thread: string, file: string) =>
  createHmac("sha256", KEY).update(`${thread}\0${file}`).digest("hex");

/** Whether `k` is this server's own signature for `file` in `thread`. */
export function signedStill(thread: string, file: string, k: string): boolean {
  const want = Buffer.from(sign(thread, file));
  const got = Buffer.from(k);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** What a probe of a file found, with its size and time changed then: one probe per file version, the last kept. */
type Seen = { video: boolean; fps: number; size: string; seconds: number };
// ponytail: one entry per distinct path for the server's life, so it grows with every file ever drawn; cap it (LRU) if that ever shows.
export const rates = new Map<string, { stamp: string; rate: Promise<Seen | undefined> }>();

/** `path`'s probe, once per version of the file. None for a file that's gone or can't be read. */
function seen(path: string): Promise<Seen | undefined> | undefined {
  let at: ReturnType<typeof statSync>;
  try {
    at = share(path) ? undefined : statSync(path, { throwIfNoEntry: false });
  } catch {
    return; // EACCES, ENAMETOOLONG, ELOOP, a NUL byte: this one file's length isn't known, the list still loads
  }
  if (!at?.isFile()) return;
  const stamp = `${at.size}\0${at.mtimeMs}`;
  const had = rates.get(path);
  if (had?.stamp === stamp) return had.rate;
  // An MPEG-TS too: its copy (#900) can take a minute to make, and says the same rate.
  const rate = probe(path).then(
    (x) => ({ video: x.video, fps: x.fps, size: x.size, seconds: x.seconds }),
    () => undefined,
  );
  // A changed file replaces its entry, so there's one per path, not one per version (#612).
  rates.set(path, { stamp, rate });
  return rate;
}

/**
 * `tl`'s clips, texts and overlays with the times that show them (#1145), from the places the
 * render gives them. A quarter into a frame: a player asked for a frame's own time can show the one before.
 */
function seenIn(tl: Timeline, file: string, p: Project, fps: number) {
  const cut = compile(p, dirname(file));
  const clips = place(cut.clips, fps);
  if (!clips.length) return {};
  const { layer } = onClips(clips, fps);
  const seen = (at: number, end: number): [number, number] => [
    (at + 0.25) / fps,
    (end - 0.75) / fps,
  ];
  const over = (bars: Timeline["texts"], layers: { from: number; to: number }[]) =>
    bars.map((bar, i) => {
      const { from, to } = layer(layers[i] as (typeof layers)[number]);
      return { ...bar, seen: seen(Math.round(from * fps), Math.round(to * fps)) };
    });
  return {
    clips: tl.clips.map((bar, i) => {
      const { at, frames } = clips[i] as (typeof clips)[number];
      return { ...bar, seen: seen(at, at + frames), shownFrom: at / fps };
    }),
    texts: over(tl.texts, cut.texts),
    inserts: over(tl.inserts, cut.inserts),
  };
}

/**
 * `clips` with each masked grade's mask in its still's address, shaped for the
 * frame the render shows the clip in (#917). None for a subject mask, which
 * only the render can find, or for footage whose size can't be read.
 */
async function withMasks(clips: Timeline["clips"], file: string, p: Project) {
  const ratio = (size?: string) => {
    const [w = 0, h = 0] = (size ?? "").split("x").map(Number);
    return w && h ? w / h : undefined;
  };
  const sizeOf = async (path?: string) =>
    path ? (await seen(resolve(dirname(file), path)))?.size : undefined;
  return Promise.all(
    clips.map(async (bar, i) => {
      const c = p.clips[i];
      const mask = c && (mainGrade(c)?.mask as Mask | undefined);
      if (!c || !mask || mask.shape === "subject" || !bar.still) return bar;
      // A split frames no clip by itself: each is brought to the first's shape.
      const first = await sizeOf(p.clips[0]?.path);
      const [source, out] = [
        ratio(await sizeOf(c.path)),
        ratio(p.split ? first : (p.size ?? first)),
      ];
      if (!source || !out) return bar;
      const { from, to, speed } = c;
      const framing = p.split ? {} : { focus: c.focus, zoom: c.zoom, moves: c.moves };
      // A `contain` clip shows its whole picture, less its zoom, as if the render had its shape.
      const shape = !p.split && c.fit ? source : out;
      const id = keptMask({ mask, clip: { from, to, speed, ...framing }, source, out: shape });
      return { ...bar, still: `${bar.still}&mask=${id}`, masked: "paused" as const };
    }),
  );
}

/**
 * `tl` with its frame rate (#569), as the render takes it: the project's, or
 * its first clip's footage's. None when that can't be read (no ffprobe, a
 * file that's gone), and the page steps 1/30 s. Each sound's bar is as long
 * as its file plays from its `skip`, as the render plays it (#721); a looped
 * one, or one whose file can't be read, runs to the video's end.
 */
export async function withRate(tl: Timeline, file: string, p: Project): Promise<Timeline> {
  const first = p.clips[0] && resolve(dirname(file), p.clips[0].path);
  const footage = (!p.fps || tl.split) && first ? await seen(first) : undefined;
  const picture = footage?.video ? footage : undefined;
  const fps = p.fps ?? picture?.fps;
  // A split crops every clip to the first's shape before taking its areas (render/cut.ts), so the page does too.
  const [w = 0, h = 0] = (picture?.size ?? "").split("x").map(Number);
  const split = tl.split && w && h ? { ...tl.split, aspect: w / h } : tl.split;
  const sound = await Promise.all(
    (tl.sound ?? []).map(async (bar, i) => {
      const s = p.audio[i];
      if (!s?.path || s.loop) return bar;
      const seconds = (await seen(resolve(dirname(file), s.path)))?.seconds;
      if (!seconds) return bar;
      return { ...bar, length: Math.max(0, Math.min(bar.length, seconds - (s.skip ?? 0))) };
    }),
  );
  const timed = fps ? { ...tl, ...seenIn(tl, file, p, fps) } : tl;
  return {
    ...timed,
    ...(timed.clips && { clips: await withMasks(timed.clips, file, p) }),
    ...(fps && { fps }),
    ...(split && { split }),
    ...(tl.sound && { sound }),
  };
}

/**
 * How the address of a still or a wave names the file `full`, as `file`, and what signs it. A file
 * in the thread's folder is named from it. One anywhere else, such as a file attached to a
 * message and cut from where it is (#559), is named whole and signed: those
 * routes read outside the thread's folder only what a project file
 * named, never what a page asks for by itself.
 */
function named(t: WorkspaceThread, full: string) {
  const rel = relative(t.dir, full);
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return {
    thread: encodeURIComponent(t.id),
    file: encodeURIComponent(outside ? full : rel.split(sep).join("/")),
    k: outside ? `&k=${sign(t.id, full)}` : "",
  };
}

/** A still's address for `path` (from `base`) at `t`. */
export const stillOf = (
  t: WorkspaceThread,
  base: string,
  path: string,
  at: number,
  there = isThere,
) => {
  const full = resolve(base, path);
  if (!there(full)) return;
  const { thread, file, k } = named(t, full);
  return `/api/threads/${thread}/still?file=${file}&t=${secs(at)}${k}`;
};

/**
 * The address of the sound wave of `path` (from `base`). None for a picture, which has no sound.
 * `v` makes it another address once the file is replaced, and decides nothing about what's read.
 */
const waveOf = (t: WorkspaceThread, base: string, path: string, there: typeof isThere) => {
  const full = resolve(base, path);
  if (!canSound(full) || !there(full)) return;
  const { thread, file, k } = named(t, full);
  let v = "";
  try {
    const { size, mtimeMs } = statSync(full);
    v = `&v=${size}-${Math.round(mtimeMs)}`;
  } catch {
    // Gone just now, or not for us to look at: the route says so.
  }
  return `/api/threads/${thread}/wave?file=${file}${k}${v}`;
};

/**
 * Where a clip that starts at `start` is heard, when a J or L cut moved its `sound`: by the render's
 * own arithmetic (`onClips`), in seconds and not frames, as the clips' own starts and lengths are.
 */
const heardAt = (c: { from: number; speed?: number }, start: number, sound: Span) => ({
  start: start + (sound.from - c.from) / (c.speed ?? 1),
  length: (sound.to - sound.from) / (c.speed ?? 1),
  from: sound.from,
});
type Span = { from: number; to: number };

export function timeline(t: WorkspaceThread, name: string, file: string, p: Project): Timeline {
  const { at, length } = starts(p);
  const base = dirname(file);
  // Texts, inserts and sounds tied to a clip are timed from that clip's start.
  const origin = (clip?: string) => (clip === undefined ? 0 : (at.get(clip) ?? 0));
  // One look at the disk a file, however many clips are cut from it.
  const looks = new Map<string, boolean | undefined>();
  const there = (full: string) => {
    if (!looks.has(full)) looks.set(full, isThere(full));
    return looks.get(full);
  };
  const lost = (path?: string) =>
    path && there(resolve(base, path)) === false ? { missing: basename(path) } : {};
  const waves = new Map<string, string | undefined>();
  const wave = (path: string) => {
    if (!waves.has(path)) waves.set(path, waveOf(t, base, path, there));
    return waves.get(path);
  };
  const [gone, luts] = [lutsGoneFrom(p), lutMarks(p)];
  const heard = compile(p, base).clips.map((c) => c.sound);
  return {
    name,
    length,
    ...(gone.length > 0 && { lutsGone: gone }),
    ...(Object.keys(luts).length > 0 && { luts }),
    clips: p.clips.map((c, i) => {
      const grade = gradeOf(c);
      const sound = heard[i];
      const before = p.clips[i - 1];
      // As `starts` has it: a transition longer than all that's before it starts at 0.
      const over =
        before && c.transition
          ? Math.min(c.transition.duration, (at.get(before.id) ?? 0) + lengthOf(before))
          : 0;
      return {
        id: c.id,
        start: at.get(c.id) ?? 0,
        length: lengthOf(c),
        label: basename(c.path, extname(c.path)),
        still: stillOf(t, base, c.path, c.from, there),
        wave: wave(c.path),
        ...(sound && { heard: heardAt(c, at.get(c.id) ?? 0, sound) }),
        ...(over > 0 && { over }),
        ...lost(c.path),
        from: c.from,
        to: c.to,
        ...(c.speed !== undefined && c.speed !== 1 && { speed: c.speed }),
        ...(grade && { grade }),
        ...(mainGrade(c)?.mask ? { masked: "never" as const } : {}),
        // A split stacks areas of the source instead, sent once below.
        ...(!p.split && { focus: c.focus, zoom: c.zoom, moves: c.moves }),
        ...(!p.split && c.fit && { fit: c.fit, background: c.background }),
      };
    }),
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
      still: /\.html?$/i.test(x.path) ? undefined : stillOf(t, base, x.path, 0, there),
      ...lost(x.path),
      // Where it sits in the picture, without the points a box that follows something has.
      ...(x.box && { box: { x: x.box.x, y: x.box.y, w: x.box.w, h: x.box.h } }),
      ...(x.box?.path && { follows: true as const }),
    })),
    sound: p.audio.map((s) => {
      const start = origin(s.clip) + s.at;
      return {
        id: s.id,
        start,
        // To the video's end until withRate reads the file's length (#721).
        length: s.generator?.length ?? Math.max(0, length - start),
        label: s.path ? basename(s.path) : "music",
        ...(s.path && { wave: wave(s.path) }),
        ...(s.skip && { skip: s.skip }),
        ...(s.volume !== undefined && s.volume !== 1 && { volume: s.volume }),
        ...(s.loop && { loop: true as const }),
        ...lost(s.path),
        from: s.at,
        origin: origin(s.clip),
      };
    }),
    ...captioned(p),
    ...(p.split && { split: p.split }),
  };
}

/**
 * The library's fonts. It's found from where a video's project file sits,
 * `videos/<name>/project.json`, as the edit tool's `checkFonts` finds it, so
 * what's offered is what a change takes.
 */
const ownFonts = (t: WorkspaceThread) => libraryFonts(join(t.dir, "videos", "any", "project.json"));

/**
 * The fonts a text in the thread can be set in: the pinned families, then the
 * library's. A library font is listed only when its name asks for it: not one
 * named like a pinned family, or like an earlier file in all but case.
 */
export function fontsOf(t: WorkspaceThread): string[] {
  const library = ownFonts(t);
  const own = library.filter((f) => findFont(f.name, library)?.file === f.file);
  return [...CAPTION_FONTS, ...own.map((f) => f.name)];
}

/** The name `fontsOf` lists the font `name` asks for by. One that isn't listed stays as it came. */
export function listedFont(t: WorkspaceThread, name: string): string {
  const library = ownFonts(t);
  const family = findFont(name, library)?.family;
  const listed = family && fontsOf(t).find((n) => findFont(n, library)?.family === family);
  return listed || name.trim();
}
