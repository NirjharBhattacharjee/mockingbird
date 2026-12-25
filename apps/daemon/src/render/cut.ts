import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CaptionStyle, captionStyle, parseSrt } from "@mockingbird/captions";
import { lengthOf } from "@mockingbird/timeline";
import { captionFontWarning } from "../captions/burn.ts";
import { CAPTIONS_Y } from "../captions/style.ts";
import { EFFECTS, type Effect } from "../effects/catalog.ts";
import { checkEffects } from "../effects/filters.ts";
import type { Mask } from "../effects/masks.ts";
import { isSubject, unmaskSubjects } from "../effects/subject.ts";
import { BT709, toSdrFor } from "../inspect/hdr.ts";
import { gradedAs, is601, needs709, TO_709, to709 } from "../inspect/matrix.ts";
import { firstAfter, heldFrom, probe, SQUARE } from "../inspect/probe.ts";
import { hold, isCached, trimCache } from "../install/cache.ts";
import { mockingbirdHome, requireFile } from "../runtime.ts";
import { CLIPS_PER_PASS, inBatches, joinBatches } from "./batch.ts";
import { opened, timeline } from "./camera.ts";
import { DUCK, duckNote } from "./duck.ts";
import { read, solidNote } from "./insert.ts";
import type { Sound } from "./mix.ts";
import { onePass } from "./pass.ts";
import { checkLeft, pastEnd, tooFar } from "./past-end.ts";
import { framesOf, onClips, type Placed, place } from "./place.ts";
import type { Fraction } from "./progress.ts";
import { segmented } from "./segmented.ts";
import { readSources, sourcesOf } from "./sources.ts";
import { subjectMasks } from "./subjects.ts";
import { type Area, BLENDS, type Clip, type Insert, type Shaped, type Text } from "./types.ts";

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
  out?: string;
  /** The file the default output is named after and put beside: the source, unless this is render's last pass over joined batches. */
  named?: string;
  /** The default output is `<named>-<kind>-N.mp4`. */
  kind?: string;
  /** Half the size, encoded as fast as x264 goes: a preview to check the edit with. */
  draft?: boolean;
  /** The sound alone, as an .m4a: the picture is built but not encoded (#170). */
  soundOnly?: boolean;
  /** A project's: rendered from cached segments, so an edit renders only what it changed (#165). */
  cache?: boolean;
  /** Everything over the cut and its sounds are where `onClips` puts them already (#1089). */
  onFrames?: boolean;
};

/**
 * `effects` checked, and each LUT they read there. On an insert or an
 * adjustment layer (`picture`), only effects that work on a picture laid
 * over the cut: a sound effect or interpolate there would do nothing (#257).
 */
function checkFx(effects: unknown, what: string, picture = false) {
  for (const [n, e] of checkEffects(effects, what).entries()) {
    if (picture && (EFFECTS[e.name]?.kind !== "video" || e.name === "interpolate")) {
      throw new Error(`${what}[${n}]: ${e.name} works on a clip, not on what's laid over the cut`);
    }
    if (typeof e.file === "string") requireFile(e.file, "LUT");
  }
}

/** Every clip, insert and layer checked before anything is read, and each file they name there. */
function checkCut(
  path: string,
  clips: Clip[],
  { inserts, adjust, sounds }: Required<Pick<Cut, "inserts" | "adjust" | "sounds">>,
) {
  if (!clips.length) throw new Error("No clips: give at least one { from, to } in seconds.");
  for (const [i, c] of clips.entries()) {
    if (!(Number.isFinite(c.from) && Number.isFinite(c.to) && c.from >= 0 && c.to > c.from)) {
      throw new Error(`A clip needs 0 <= from < to, in seconds; got ${JSON.stringify(c)}.`);
    }
    checkFx(c.effects, `clips[${i}].effects`);
  }
  for (const [i, t] of inserts.entries()) {
    if (t.blend !== undefined && !BLENDS.includes(t.blend)) {
      throw new Error(`inserts[${i}].blend must be one of ${BLENDS.join(", ")}; got ${t.blend}`);
    }
    if (t.blend && t.blend !== "normal" && t.box) {
      throw new Error(`inserts[${i}]: a blend mode covers the whole frame, so it can't have a box`);
    }
    checkFx(t.effects, `inserts[${i}].effects`, true);
  }
  for (const [i, a] of adjust.entries()) {
    if (!(a.to > a.from)) throw new Error(`adjust[${i}] needs from < to`);
    if (!a.effects.length) throw new Error(`adjust[${i}] needs effects`);
    checkFx(a.effects, `adjust[${i}].effects`, true);
  }
  const files = sourcesOf(path, clips);
  for (const file of [...files, ...inserts.map((i) => i.path), ...sounds.map((s) => s.path)]) {
    requireFile(file, "File");
  }
}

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
  const said = await renderCut(...args).finally(() => setTimeout(() => trimCache(home)));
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
    out,
    named = path,
    kind = "short",
    draft = false,
    soundOnly = false,
    cache = false,
    onFrames = false,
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
  for (const c of clips) {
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
    if (!("held" in c) && tooFar(c, from.seconds)) throw pastEnd(c, path, from.seconds);
  }
  // The whole cut has sound if any clip does; a clip without fills its stretch with silence.
  const audio = clips.some((c) => of(c).audio);
  // An HDR source is brought to SDR first, or it comes out flat and grey (#252). The
  // SDR clips beside one are labelled BT.709 to match, or an untagged clip first (or
  // a segment of only SDR clips) leaves the whole file untagged. A BT.601 one is made it.
  const hdr = clips.some((c) => of(c).transfer);
  // A grade is BT.709, so the clips it's on, beside or under are read as that, or made it (#1080).
  const graded = [...clips, ...inserts, ...adjust].some((c) => gradedAs(c.effects));
  // So is an edit with a picture over a clip with no tag (#1138).
  const under = !!inserts.length && needs709(clips.map((c) => of(c).matrix));
  const { starts } = timeline(clips);
  const as709 = (c: Clip, i: number) => {
    const from = starts[i] as number;
    const over = adjust.filter((a) => a.from < from + lengthOf(c) && a.to > from);
    const as = gradedAs(c.effects, ...over.map((a) => a.effects));
    if (hdr) return is601(of(c).matrix) && as !== "log" ? `${TO_709},${BT709}` : BT709;
    return graded || under ? to709(of(c).matrix, graded ? as === "tag" : under) : undefined;
  };
  const shaped = clips.map((c, i) => ({
    ...c,
    path: copies.get(c.path ?? path),
    silent: audio && !of(c).audio,
    sdr: toSdrFor(of(c).transfer) ?? as709(c, i),
  }));
  // A subject mask is made before the graph (MODNet runs outside ffmpeg, #260); sound-only skips it.
  // Said before any mask is made, which can take minutes.
  for (const fx of [...adjust.map((a) => a.effects), ...inserts.map((i) => i.effects ?? [])]) {
    if (fx.some(isSubject)) {
      throw new Error("A subject mask goes on a clip's effects, not a layer or insert's.");
    }
  }
  if (soundOnly) for (const c of shaped) c.effects = unmaskSubjects(c.effects);
  const rate = fps ?? source.fps;
  for (const [i, c] of shaped.entries()) {
    // To the millisecond a project's times are rounded to: 0.033 s is a frame at 30 a second.
    if (lengthOf(c) + 1e-3 < 1 / rate) {
      throw new Error(
        `Clip ${i + 1} (${c.from} to ${c.to} s) lasts ${lengthOf(c).toFixed(3)} s, less than one frame at ${rate} a second. Make it longer or take it out.`,
      );
    }
  }
  // A source without a grid of frames can have gaps, or frames off their places: each clip is
  // opened at the frame on screen at its start (#846, #851). A proxy says which.
  await inBatches(shaped, 8, async (c) => {
    if ("held" in c) return;
    const { grid, zero } = of(c);
    const held = grid ? firstAfter(grid, c.from) : await heldFrom(c.path ?? path, c.from, zero);
    if (held !== undefined) c.held = held;
  });
  await inBatches(shaped, 8, (c, i) =>
    checkLeft({ ...c, path: clips[i]?.path ?? path }, c.path ?? path, of(c)),
  );
  const masked = soundOnly ? [] : shaped.filter((c) => c.effects?.some(isSubject));
  // Making them takes far longer than the render, so they come first in its progress (#743).
  const { files: masks, progress } = await subjectMasks(
    masked.map((c) => ({
      ...{ path: c.path ?? path, from: c.from, to: c.to, size: of(c).size, fps: of(c).fps },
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
  const placed = await Promise.all(laid.map((i) => read(i, graded || hdr || under)));
  // A split takes its areas from one picture, so its clips are brought to the first's size.
  const frameSize = split ? source.size : (size ?? source.size);
  const bare =
    !soundOnly &&
    !said?.trim() &&
    !texts.length &&
    !split &&
    !draft &&
    !inserts.length &&
    !adjust.length &&
    clips.every((c) => !c.transition && !c.sound && (c.speed ?? 1) === 1 && !c.effects?.length);
  // Nothing drawn and every clip as recorded: copying (#166) beats encoding segments to cache.
  if (cache && !soundOnly && !bare) {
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
      out,
      named,
      kind,
      draft,
      language,
      progress,
      grid: (c) => of(c).grid,
    });
    if (made) return made;
  }
  const over = {
    ...{ captions: said, texts: lines, adjust: layers, sounds: heard },
    captionsY,
    captionStyle: style,
    out,
    named,
    kind,
    draft,
    soundOnly,
    language,
  };
  const look = { audio, size: frameSize, fps: rate, split };
  if (clips.length > CLIPS_PER_PASS) {
    return await renderBatches(path, cut, look, { ...over, inserts: placed, progress });
  }
  return await onePass(path, cut, { ...over, ...look, inserts: placed, progress, bare, probes });
}

/**
 * An edit of more clips than one ffmpeg opens: cut, framed and split in
 * batches that are joined, then everything `over` it laid on in one more pass.
 */
async function renderBatches(
  path: string,
  clips: (Shaped & Placed)[],
  look: Parameters<typeof joinBatches>[3],
  { progress, ...over }: Cut,
): Promise<string> {
  const batches = mkdtempSync(join(tmpdir(), "mockingbird-batches-"));
  try {
    // The batches are the first half of the progress, the pass over them the second.
    const length = framesOf(clips) / look.fps;
    const half = (s: number) => progress?.((s / length) * 0.5);
    const joined = await joinBatches(path, clips, batches, look, half);
    // The file's own length is rounded to the millisecond, and a clip can't end past it.
    const { seconds } = await probe(joined);
    // Framed and split already; this pass lays everything else over it.
    return await renderCut(joined, [{ from: 0, to: Math.min(seconds, length) }], {
      ...{ ...over, onFrames: true, fps: look.fps },
      progress: progress && ((f) => progress(0.5 + f / 2)),
    });
  } finally {
    rmSync(batches, { recursive: true, force: true });
  }
}
