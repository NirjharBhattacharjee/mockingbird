import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CaptionStyle, captionStyle, parseSrt } from "@mockingbird/captions";
import { lengthOf } from "@mockingbird/timeline";
import { captionFontWarning } from "../captions/burn.ts";
import { CAPTIONS_Y } from "../captions/style.ts";
import type { Effect } from "../effects/catalog.ts";
import type { Mask } from "../effects/masks.ts";
import { isSubject, unmaskSubjects } from "../effects/subject.ts";
import { heldAt } from "../inspect/held.ts";
import { probe, SQUARE } from "../inspect/probe.ts";
import { hold, isCached, trimCache } from "../install/cache.ts";
import { jobMemory, mostMemory } from "../memory.ts";
import { mockingbirdHome, requireFile } from "../runtime.ts";
import { withTurn } from "../turn.ts";
import {
  batches,
  CLIPS_PER_PASS,
  type Fits,
  fewEnough,
  inBatches,
  joinBatches,
  together,
} from "./batch.ts";
import { inside, opened, stretch, timeline } from "./camera.ts";
import { checkCut } from "./check-cut.ts";
import { colours } from "./colours.ts";
import { copyable } from "./copy.ts";
import { markHardware } from "./decoding.ts";
import { DUCK, duckNote } from "./duck.ts";
import { read, solidNote } from "./insert.ts";
import type { Target } from "./loudness.ts";
import type { Sound } from "./mix.ts";
import { onePass } from "./pass.ts";
import { checkLeft, pastEnd, tooFar } from "./past-end.ts";
import { framesOf, onClips, type Placed, place } from "./place.ts";
import type { Fraction } from "./progress.ts";
import { checkHeld, room } from "./room.ts";
import { segmented } from "./segmented.ts";
import { readSources, sourcesOf } from "./sources.ts";
import { subjectMasks } from "./subjects.ts";
import type { Area, Clip, Insert, Shaped, Text } from "./types.ts";

type Pass = Parameters<typeof onePass>[2];

/** What `render` lays over the cut, and how it writes the file. */
type Cut = {
  progress?: Fraction;
  /** The captions' language (a Whisper code): a project's, over the user's setting. */
  language?: string;
  size?: string;
  fps?: number;
  split?: { top: Area; bottom: Area };
  captions?: string;
  captionsY?: number;
  /** How the captions and texts look (#276); `classic` if not given. */
  captionStyle?: CaptionStyle;
  texts?: Text[];
  inserts?: Insert[];
  /** Adjustment layers (#198): effects on everything under the text, each for its stretch. */
  adjust?: { from: number; to: number; effects: Effect[] }[];
  sounds?: (Sound & { path: string })[];
  /** What the finished sound is brought to; LUFS if not given. */
  loudness?: Target;
  out?: string;
  /** The file the default output is named after and put beside: the source, unless this is render's last pass over joined batches. */
  named?: string;
  /** The default output is `<named>-<kind>-N.mp4`. */
  kind?: string;
  /** Half the size, encoded as fast as x264 goes: a preview to check the edit with. */
  draft?: boolean;
  /** The sound alone, as an .m4a: no picture is read, drawn or encoded (#170, #906). */
  soundOnly?: boolean;
  /** A project's: rendered from cached segments, so an edit renders only what it changed (#165). */
  cache?: boolean;
  /** Everything over the cut and its sounds are where `onClips` puts them already (#1089). */
  onFrames?: boolean;
  /** Only the picture of these frames, and what's around them to a segment's edges: see `segmented` (#978). */
  only?: Parameters<typeof segmented>[2]["only"];
  /** The bytes one ffmpeg is planned to stay under (#1356); a test passes its own. */
  memory?: number;
};

/**
 * Cuts `clips` out of a video and joins them into one MP4, optionally 9:16
 * or split, with captions, text, inserts and sounds. The client chooses all
 * of those; this only runs ffmpeg. Captions are drawn as images with Core
 * Text and laid over the picture; failing that, drawn by ffmpeg if it has
 * libass; failing that, put in a subtitle track and an .srt beside the video.
 *
 * A project's clips each have their own `path` and come with `fit`: each is
 * framed to `size` (default the first clip's source) at `fps` (default its
 * rate), so clips from different sources join.
 */
export async function render(...args: Parameters<typeof renderCut>): Promise<string> {
  // Once it's done, every render cache folder is held to its cap (#586), under
  // the home it started with, whatever the environment says by then.
  const home = mockingbirdHome();
  const said = await withTurn(() => renderCut(...args)).finally(() =>
    setTimeout(() => trimCache(home)),
  );
  const o = args[2] ?? {};
  // Ducking is a compressor keyed on the speech, so a cut with no sound has nothing to duck under.
  const [path, clips] = args;
  const files = new Set(clips.map((c) => c.path ?? path));
  const speech = (await Promise.all([...files].map((f) => probe(f, { grid: false })))).some(
    (p) => p.audio,
  );
  const ducked = speech ? o.sounds?.find((s) => s.duck) : undefined;
  return (
    said +
    duckNote(ducked && (ducked.ducking ?? DUCK)) +
    (o.soundOnly ? "" : await solidNote(o.inserts)) +
    captionFontWarning(o.captions, o.captionStyle ?? captionStyle(undefined))
  );
}

async function renderCut(
  path: string,
  clips: Clip[],
  {
    size,
    fps,
    split,
    captions,
    captionsY = CAPTIONS_Y,
    captionStyle: style = captionStyle(undefined),
    texts = [],
    inserts = [],
    adjust = [],
    sounds = [],
    loudness,
    out,
    named = path,
    kind = "short",
    draft = false,
    soundOnly = false,
    cache = false,
    onFrames = false,
    only,
    memory: given,
    language,
    progress: whole,
  }: Cut,
): Promise<string> {
  requireFile(path, "File");
  checkCut(path, clips, { inserts, adjust, sounds });
  const files = sourcesOf(path, clips);
  // MPEG-TS footage is read from its copy (#900). What's said of it names the file.
  const { copies, probes } = await readSources(files);
  using _ = hold([...copies.values()].filter(isCached));
  const of = (c: Clip) => probes.get(c.path ?? path) as Awaited<ReturnType<typeof probe>>;
  const source = probes.get(path) as Awaited<ReturnType<typeof probe>>;
  for (const [i, c] of clips.entries()) {
    const from = of(c);
    if (!from.video) throw new Error(`${c.path ?? path} has no video, only audio.`);
    // A J or L cut's sound has to be there too.
    const range = opened(c);
    if (range.from < 0) {
      throw new Error(
        `A J cut needs sound from ${range.from.toFixed(2)}s, before the start of ${c.path ?? path}.`,
      );
    }
    // A clip past the end would come out short, and captions timed to it would drift. A hair
    // past is a rounded time (`pauses`, a project's milliseconds): clamped below (#904).
    // A draft's proxy was checked when it was made: `held` is there, if only as undefined.
    if (!("held" in c) && tooFar(c, from.seconds)) throw pastEnd(c, path, from.seconds, i + 1);
  }
  // The whole cut has sound if any clip does; a clip without fills its stretch with silence.
  const audio = !only && clips.some((c) => of(c).audio);
  const { sdr, made } = colours(
    clips,
    inserts,
    adjust,
    of,
    // What `only` makes goes back under a page, so it's read as a clip under one is.
    !!captions?.trim() || !!texts.length || !!only,
  );
  // A split takes its areas from one picture, so its clips are brought to the first's size.
  const frameSize = split ? source.size : (size ?? source.size);
  const shaped = clips.map((c, i) => ({
    ...c,
    path: copies.get(c.path ?? path),
    silent: audio && !of(c).audio,
    sides: of(c).sides,
    sdr: sdr[i],
    // A split takes its areas from the whole picture, as `focus` and `zoom` don't apply to it either.
    ...(c.fit && !split && { inner: inside(of(c).size, frameSize) }),
  }));
  // A subject mask is made before the graph (MODNet runs outside ffmpeg, #260); sound-only skips it.
  // Said before any mask is made, which can take minutes.
  for (const fx of [...adjust.map((a) => a.effects), ...inserts.map((i) => i.effects ?? [])]) {
    if (fx.some(isSubject)) {
      throw new Error("A subject mask goes on a clip's effects, not a layer or insert's.");
    }
  }
  if (soundOnly) for (const c of shaped) c.effects = unmaskSubjects(c.effects);
  else await markHardware(shaped, of);
  const rate = fps ?? source.fps;
  for (const [i, c] of shaped.entries()) {
    // To the millisecond a project's times are rounded to: 0.033 s is a frame at 30 a second.
    if (lengthOf(c) + 1e-3 < 1 / rate) {
      throw new Error(
        `Clip ${i + 1} (${c.from} to ${c.to} s) lasts ${lengthOf(c).toFixed(3)} s, less than one frame at ${rate} a second. Make it longer or take it out.`,
      );
    }
  }
  // Off a grid of frames there can be gaps: a clip opens on the frame on screen (#846, #851). A proxy says which.
  await inBatches(shaped, 8, async (c) => {
    if ("held" in c) return;
    const { grid } = of(c);
    const held = await heldAt(c.path ?? path, c.from, of(c));
    if (held !== undefined) c.held = held;
    else if (grid) c.shown = stretch(grid, c, rate);
  });
  for (const [i, c] of shaped.entries())
    checkLeft({ ...c, path: clips[i]?.path ?? path }, c.path ?? path, of(c), rate, i + 1);
  // What each file's picture is, inserts' too, to know how much one ffmpeg takes (#1356).
  const pictures = new Map(probes);
  const learn = async (files: string[]) => {
    const unread = soundOnly ? [] : [...new Set(files)].filter((f) => !pictures.has(f));
    await inBatches(unread, 8, async (file) => {
      // One that can't be read is ffmpeg's to say.
      const p = await probe(file, { grid: false }).catch(() => undefined);
      if (p) pictures.set(file, p);
    });
  };
  await learn(inserts.map((i) => i.path));
  const memory = given ?? jobMemory();
  // A split is drawn tall whatever size its clips are brought to.
  const drawnAt = split ? { size: "1080x1920", framed: frameSize } : { size: frameSize };
  const budget = { ...drawnAt, fps: rate, memory };
  const space = room(budget, (file) => pictures.get(file ?? path));
  // Nothing can part these, so they're held only to what the computer has.
  const most = { ...budget, memory: given ?? mostMemory() };
  if (!soundOnly) checkHeld(place(shaped, rate), inserts, adjust, space, most);
  const masked = soundOnly ? [] : shaped.filter((c) => c.effects?.some(isSubject));
  // Making them takes far longer than the render, so they come first in its progress (#743).
  const { files: masks, progress } = await subjectMasks(
    masked.map((c) => ({
      ...{ path: c.path ?? path, from: c.shown?.from ?? c.from, to: c.shown?.to ?? c.to },
      ...{ size: of(c).size, fps: of(c).fps },
      prefix: `${c.sdr ? `${c.sdr},` : ""}${SQUARE},`,
      home: mockingbirdHome(),
    })),
    timeline(shaped).length * rate,
    (m) => console.error(m),
    whole,
  );
  for (const [i, c] of masked.entries()) {
    const mask = { file: masks[i], size: of(c).size };
    c.effects = c.effects?.map((e) =>
      isSubject(e) ? { ...e, mask: { ...(e.mask as Mask), ...mask } } : e,
    );
  }
  // On whole frames once, for every kind of render, and what's on a cut with it (#837).
  const cut = place(shaped, rate);
  const on = onClips(cut, rate, onFrames);
  const [said, heard] = [on.captions(captions), sounds.map(on.sound)];
  // Clamped once placed, so no cut or caption after it moves; the last frame and silence fill it.
  for (const c of cut) {
    const end = of(c).seconds || Number.POSITIVE_INFINITY;
    c.to = Math.min(c.to, end);
    if (c.sound) c.sound = { ...c.sound, to: Math.min(c.sound.to, end) };
  }
  const [laid, layers, lines] = [inserts.map(on.layer), adjust.map(on.layer), texts.map(on.layer)];
  const placed = await Promise.all(laid.map((i) => read(i, made)));
  // A photo can be read from a PNG of it.
  await learn(placed.map((i) => i.path));
  const bare =
    !soundOnly &&
    !said?.trim() &&
    !texts.length &&
    !split &&
    !draft &&
    !inserts.length &&
    !adjust.length &&
    clips.every((c) => !c.transition && !c.sound && (c.speed ?? 1) === 1 && !c.effects?.length);
  // The sound alone opens no picture.
  const fits: Fits = soundOnly ? fewEnough : space.fits;
  // More than one ffmpeg should open for its memory, not its number (#1356).
  const tight = !soundOnly && space.needs(cut, [...placed, ...layers]) > memory;
  const over = {
    ...{ captions: said, texts: lines, adjust: layers, sounds: heard },
    captionsY,
    captionStyle: style,
    loudness,
    out,
    named,
    kind,
    draft,
    soundOnly,
    language,
    fits,
  };
  const look = { audio, size: frameSize, fps: rate, split };
  const pass = { ...over, ...look, inserts: placed, progress, bare, probes };
  // Too much to encode at once can still be copied, which opens little.
  const first = of(clips[0] as Clip);
  if (tight && bare && !only && cut.length <= CLIPS_PER_PASS && copyable(first, look)) {
    const copied = await onePass(path, cut, { ...pass, onlyCopied: true });
    if (copied) return copied;
  }
  // One clip with nothing over it can't be parted.
  const parted = tight && (cut.length > 1 || placed.length + layers.length > 0);
  // Nothing drawn and every clip as recorded: copying (#166) beats encoding segments to cache.
  if (parted || (cache && !soundOnly && (!bare || only))) {
    const made = await segmented(path, cut, {
      audio,
      size: frameSize,
      fps: rate,
      split,
      cues: said?.trim() ? parseSrt(said.trim()) : [],
      captionsY,
      style,
      texts: lines,
      inserts: placed,
      adjust: layers,
      sounds: heard,
      loudness,
      out,
      named,
      kind,
      draft,
      language,
      progress,
      only,
      fits,
      keep: cache,
      // A clip well past its picture's end stays whole: a piece from there has no frame (#948).
      grid: (c) => (c.to > of(c).pictureEnd + 0.1 ? undefined : of(c).grid),
    });
    if (made) return made;
  }
  // They fit but for what's over them, or in batches. If not, transitions join them all.
  const joins = tight && cut.length > 1 && (fits(cut) || batches(cut, fits).length > 1);
  // Clips with no sound aren't opened for the sound alone, however many.
  if ((clips.length > CLIPS_PER_PASS || joins) && (audio || !soundOnly)) {
    return await renderBatches(path, cut, look, { ...over, inserts: placed, progress });
  }
  const all = async () => (await onePass(path, cut, pass)) as string;
  return await together(0, cut.length, all, tight && cut.length > 1);
}

/**
 * An edit of more clips than one ffmpeg opens: cut, framed and split in
 * batches that are joined, then everything `over` it laid on in one more pass.
 */
async function renderBatches(
  path: string,
  clips: (Shaped & Placed)[],
  look: Pick<Pass, "audio" | "size" | "fps" | "split">,
  { progress, fits, ...over }: Omit<Pass, keyof typeof look | "bare" | "probes">,
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-batches-"));
  try {
    // The batches are the first half of the progress, the pass over them the second.
    const length = framesOf(clips) / look.fps;
    const half = (s: number) => progress?.((s / length) * 0.5);
    const { soundOnly } = over;
    const joined = await joinBatches(path, clips, dir, { ...look, soundOnly }, half, 0, fits);
    const rest = progress && ((f: number) => progress(0.5 + f / 2));
    if (soundOnly) {
      const frames = framesOf(clips);
      const one = { from: 0, to: length, at: 0, frames, heard: { from: 0, to: frames } };
      const as = { progress: rest, bare: false, probes: new Map() };
      return (await onePass(joined, [one], { ...over, ...look, ...as })) as string;
    }
    // The file's own length is rounded to the millisecond, and a clip can't end past it.
    const { seconds } = await probe(joined);
    // Framed and split already; this pass lays everything else over it.
    return await renderCut(joined, [{ from: 0, to: Math.min(seconds, length) }], {
      // What fits in one ffmpeg is settled already.
      ...{ ...over, onFrames: true, fps: look.fps, memory: Number.POSITIVE_INFINITY },
      progress: rest,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
