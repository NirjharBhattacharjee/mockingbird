import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CaptionStyle, type Cue, drawCaptions, hanOrder, lineOf } from "@mockingbird/captions";
import { noNetwork } from "@mockingbird/motion/sandbox";
import { captionFonts, unloaded } from "../captions/burn.ts";
import { fineClock } from "../clock.ts";
import type { Effect } from "../effects/catalog.ts";
import type { Grid } from "../inspect/probe.ts";
import { hit } from "../install/cache.ts";
import { findChrome } from "../install/chrome.ts";
import { mockingbirdHome, spokenLanguage } from "../runtime.ts";
import { asOneClip, type Fits, fewEnough, sameSound, together } from "./batch.ts";
import { frameAt, seekClips } from "./camera.ts";
import { captionTracks, trackInputs } from "./caption-track.ts";
import { renderGraph } from "./graph.ts";
import { opening, type Read } from "./insert.ts";
import { level, levelledNote, speechGain, type Target } from "./loudness.ts";
import { misfit } from "./misfit.ts";
import { atLevel, mixGraph, onTime, type Sound, soundFiles } from "./mix.ts";
import { outputFor } from "./output.ts";
import { pieceRuns, readHeld } from "./pieces.ts";
import { framesOf, type Placed } from "./place.ts";
import { DRAWING, ENCODING, type Fraction, part } from "./progress.ts";
import { ffmpeg, graphFile } from "./run.ts";
import { across, ENGINE, lineCache, segments } from "./segments.ts";
import { fontStamps, stamp, stampFiles } from "./stamp.ts";
import type { Area, Shaped, Text } from "./types.ts";

/** A draft's picture: the finished one at half the size, captions and all. */
export const SMALL = "scale=trunc(iw/4)*2:trunc(ih/4)*2,setsar=1";

/**
 * A project's render from segments kept under ~/.mockingbird/cache/segments/
 * (#165), or a draft's under cache/segments-draft/ (#587): each run of clips from `segments`, a long clip in pieces (#567), is rendered with the captions,
 * texts and inserts over it, keyed by all of those, the look and the engine,
 * so an edit renders again only the segments it touches. The segments are
 * joined without encoding again, then the sounds are mixed and levelled over
 * the whole video. Undefined, having made nothing, if the captions or texts
 * can't be drawn as pictures here, or a segment comes out the wrong length:
 * render's own way handles those. A segment of more clips than one ffmpeg
 * should open, all under one layer, has them joined in batches first (#901).
 * `fits` says how many that is, by the computer's memory (#1356), and without `keep` the segments are
 * this render's alone, thrown away with it.
 */
export async function segmented(
  path: string,
  given: (Shaped & Placed)[],
  options: {
    progress?: Fraction;
    /** Where a clip's source has its frames, to cut it in pieces. */
    grid?: (c: Shaped) => Grid | undefined;
    /** How many clips go in one ffmpeg: see `batches`. */
    fits?: Fits;
    /** The segments go in the cache, for the next render of this edit. */
    keep?: boolean;
    /** The captions' language (a Whisper code), for the shapes Han characters take. */
    language?: string;
    audio: boolean;
    size: string;
    fps: number;
    split?: { top: Area; bottom: Area };
    cues: Cue[];
    captionsY: number;
    style: CaptionStyle;
    texts: Text[];
    inserts: Read[];
    adjust: { from: number; to: number; effects: Effect[] }[];
    sounds: (Sound & { path: string })[];
    loudness?: Target;
    out?: string;
    named: string;
    kind: string;
    /** Each segment encoded as a draft is, at half the size. */
    draft?: boolean;
    /** Only the segments with these frames of the video, `began` told where the first starts (#978). */
    only?: { from: number; to: number; began: (frame: number) => void };
    /** What finds a file of the wrong length (a test passes its own), and if damaged ones are being redrawn. */
    check?: typeof misfit;
    again?: boolean;
  },
): Promise<string | undefined> {
  const {
    audio,
    size,
    fps,
    split,
    cues,
    captionsY,
    style,
    texts,
    inserts,
    adjust,
    sounds,
    out,
    named,
    kind,
    draft = false,
    language: spoken,
    progress: told,
    grid,
    fits = fewEnough,
    keep = true,
    only,
    check = misfit,
    again = false,
  } = options;
  let reached = 0;
  const progress =
    told &&
    ((f: number) => {
      reached = Math.max(reached, f);
      told(reached);
    });
  // A segment never cuts through an insert or an adjustment layer.
  const covers = [...inserts, ...adjust];
  const all = pieceRuns(
    given,
    fps,
    grid ?? (() => undefined),
    (cs) => segments(cs, covers, fps, fits),
    (cs) => fits(cs, across(cs, covers, fps)),
  );
  const runs = only
    ? all.filter(({ clips: [a, ...rest] }) => {
        const [start, end] = [a as Placed, (rest.at(-1) ?? a) as Placed];
        return start.at < only.to && end.at + end.frames > only.from;
      })
    : all;
  if (!runs.length) return undefined;
  const whole = only ? runs.flatMap((r) => r.clips) : given;
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-segments-"));
  let target: string | undefined;
  let made = false;
  try {
    const lines = [...cues.map((c) => c.text), ...texts.map(lineOf)];
    const [width = 1080, height = 1920] = (split ? "1080x1920" : size).split("x").map(Number);
    const chrome = lines.length ? findChrome() : undefined;
    const wrap = noNetwork();
    const fonts = captionFonts(style, texts);
    const language = spoken ?? spokenLanguage();
    // Which shapes Han characters take: in the segment key, since it changes what's drawn.
    const han = hanOrder(language, lines);
    const drawn = lines.length
      ? await drawCaptions(lines, dir, width, height, {
          chrome,
          wrap,
          fonts,
          language,
          style,
          cache: lineCache(fonts),
          onLine: (n, of) => progress?.((n / of) * DRAWING),
        })
      : { files: [], unloaded: [] };
    if (!("files" in drawn)) return undefined;
    const layers = [
      ...cues.map(({ start, end }) => ({ start, end, y: captionsY, held: false })),
      ...texts.map(({ from, to, y }) => ({ start: from, end: to, y, held: true })),
    ].map((l, i) => ({ ...l, image: drawn.files[i] as string, text: lines[i] }));
    const put = inserts.map(({ from, to, ...rest }) => ({ ...rest, start: from, end: to }));
    const adjusted = adjust.map(({ from, to, effects }) => ({ start: from, end: to, effects }));
    const length = framesOf(whole) / fps;
    const encoded = (s: number) => progress?.(DRAWING + (s / length) * (ENCODING - DRAWING));
    const cache = keep
      ? join(mockingbirdHome(), "cache", draft ? "segments-draft" : "segments")
      : join(dir, "segments");
    mkdirSync(cache, { recursive: true });
    // ponytail: one segment at a time, since each is timed from the ones before; a first render is ~10% slower than one pass. Render the segments with nothing over them in parallel if that matters.
    const files: string[] = [];
    const counts: number[] = [];
    // How many frames of sound each has: from its first clip's sound to its last's (#853).
    const heards: (number | undefined)[] = [];
    const heardOf = (c: Placed[]) =>
      audio ? (c.at(-1) as Placed).heard.to - (c[0] as Placed).heard.from : undefined;
    let reused = 0;
    for (const { clips, first } of runs) {
      const from = (clips[0] as Placed).at;
      // Placed from the segment's own start, so one that only moved keeps its key.
      const part = clips.map(({ at, heard, ...c }) => ({
        ...{ ...c, at: at - from },
        heard: { from: heard.from - from, to: heard.to - from },
      }));
      const frames = framesOf(part);
      // What lies over this segment, by the whole video's frames, counted from its first.
      const over = <T extends { start: number; end: number }>(xs: T[]) =>
        xs.flatMap((x) => {
          const [start, end] = [frameAt(x.start, fps) - from, frameAt(x.end, fps) - from];
          if (start >= frames || end <= 0) return [];
          return [{ ...x, start: Math.max(0, start) / fps, end: end / fps }];
        });
      const laid = over(layers);
      const shown = over(put);
      const adjusting = over(adjusted);
      const key = createHash("sha256")
        .update(
          JSON.stringify([
            ENGINE,
            draft && SMALL,
            audio,
            size,
            fps,
            split ?? null,
            // A LUT edited in place changes the grade, so effects' files are stamped too.
            part.map((c) => ({
              ...c,
              // The frames are the same whoever decodes them.
              hardware: undefined,
              path: stamp(c.path ?? path),
              ...(c.effects && { effects: stampFiles(c.effects) }),
            })),
            // By its words, not its pixels: Chrome's antialiasing varies a little with the line drawn before.
            chrome ?? null,
            // Which fonts are there, and each file's size and time, say what they draw.
            fontStamps(fonts),
            han,
            style,
            laid.map((l) => [l.start, l.end, l.y, l.text]),
            shown.map(({ path: f, ...rest }) => ({
              ...rest,
              path: stamp(f),
              ...(rest.effects && { effects: stampFiles(rest.effects) }),
            })),
            adjusting.map((a) => ({ ...a, effects: stampFiles(a.effects) })),
          ]),
        )
        .digest("hex")
        .slice(0, 32);
      const file = join(cache, `${key}.mkv`);
      files.push(file);
      counts.push(frames);
      heards.push(heardOf(part));
      if (hit(file)) {
        reused++;
        encoded((from + frames) / fps);
        continue;
      }
      if (!(await readHeld(part, path))) {
        console.error(
          `${named}: a piece's first frame or its sound couldn't be read, rendering in one pass`,
        );
        return undefined;
      }
      // Its own temp name, so two renders of the same segment don't write one file.
      const tmp = join(cache, `${key}.${process.pid}-${randomUUID()}.part.mkv`);
      try {
        const [said, titles] = [laid.filter((l) => !l.held), laid.filter((l) => l.held)];
        const tracks = captionTracks(said, { dir, fps, height, y: captionsY });
        const last = first + part.length;
        const look = { audio, size, fps, split };
        const covering = [...shown, ...adjusting].map((l) => ({ ...l, from: l.start, to: l.end }));
        // Too many for one ffmpeg, all under one layer: half of its progress is joining them.
        const one = await asOneClip(
          path,
          part,
          dir,
          look,
          (s) => encoded(from / fps + s / 2),
          first,
          fits,
          covering,
        );
        const done = one ? frames / fps / 2 : 0;
        const args = [
          ...seekClips(one?.path ?? path, one ? [one.clip] : part),
          ...trackInputs(tracks),
          ...titles.flatMap((l) => ["-i", l.image]),
          ...opening(shown),
          ...graphFile(
            `${renderGraph(one ? [one.clip] : part, {
              ...(one?.look ?? look),
              overlays: [...tracks, ...titles],
              inserts: shown,
              adjust: adjusting,
              whole: true,
            })}${draft ? `;[v]${SMALL}[small]` : ""}`,
            dir,
            "segment",
          ),
          ...["-map", draft ? "[small]" : "[v]"],
          ...(audio ? ["-map", "[a]", "-c:a", "pcm_f32le"] : []),
          ...["-c:v", "libx264", "-crf", draft ? "23" : "18"],
          ...["-preset", draft ? "ultrafast" : "veryfast", "-pix_fmt", "yuv420p", tmp],
        ];
        await together(
          first,
          last,
          () =>
            ffmpeg(args, `render clips ${first + 1}-${last} of ${named}`, (s) =>
              encoded(from / fps + done + (one ? s / 2 : s)),
            ),
          !one && part.length > 1 && !fits(part),
        );
        if (one) rmSync(one.path, { force: true });
        const why = await check(tmp, frames, fps, heards.at(-1));
        if (why) {
          console.error(
            `clips ${first + 1}-${last} of ${named} came out wrong (${why}): rendering in one pass`,
          );
          return undefined;
        }
        renameSync(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
    }
    const list = join(dir, "segments.txt");
    // Each segment has its own clips' sound format. Converted here, not in the cache: a stereo clip
    // added to a mono project then redraws no picture, and a file is only written again (#836).
    const ready = audio ? await sameSound(files, dir) : files;
    // Each one's real length: a file's own is rounded to the millisecond, and that would add up (#837).
    const entries = ready.flatMap((f, i) => [
      `file '${f.replaceAll("'", "'\\''")}'`,
      `duration ${((counts[i] as number) / fps).toFixed(6)}`,
    ]);
    writeFileSync(list, entries.join("\n"));
    const joined = join(dir, "joined.mkv");
    await ffmpeg(
      ["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined],
      `join ${named}'s segments`,
    );
    // The converted copies aren't needed now, and a long edit's can come to hundreds of MB.
    for (const f of ready) if (!files.includes(f)) rmSync(f, { force: true });
    // Each was checked when it was made, so a wrong one was changed in the cache since.
    if (await check(joined, framesOf(whole), fps, heardOf(whole))) {
      const damaged: string[] = [];
      for (const [i, file] of files.entries()) {
        if (!(await check(file, counts[i] as number, fps, heards[i]))) continue;
        rmSync(file, { force: true });
        damaged.push(file);
      }
      if (damaged.length && !again) {
        console.error(
          `${damaged.length} of ${named}'s cached segments had changed: drawing them again`,
        );
        // Progress carries on from where it got to, not from 0.
        const on = progress && ((f: number) => progress(Math.max(reached, f)));
        return await segmented(path, given, { ...options, progress: on, again: true });
      }
      console.error(`${named}'s segments joined to the wrong length: rendering in one pass`);
      return undefined;
    }
    if (!keep) rmSync(cache, { recursive: true, force: true });
    // Then the sound mixed and levelled: ~1 s of a 75 s draft.
    const finish = part(progress, ENCODING, 1);
    finish?.(0.2);
    target = outputFor(named, out, false, kind);
    let loud = "";
    if (audio || sounds.length) {
      const unlevelled = join(dir, "unlevelled.mkv");
      const raise = audio && sounds.length ? await speechGain(["-i", joined], ["[0:a]"]) : 0;
      const { sounds: timed, gain } = atLevel(await onTime(sounds), raise, options.loudness);
      const graph = [
        // Timed by its samples: the file's own times are rounded to the millisecond, and by those the
        // mix cut the end up to half of one short (#1398).
        ...(audio ? ["[0:a]asetpts=N/SR/TB[speech]"] : []),
        ...mixGraph(timed, { speech: audio, length, first: 1, gain }),
      ].join(";");
      await ffmpeg(
        [
          "-i",
          joined,
          ...soundFiles(timed),
          ...["-filter_complex", graph, "-map", "0:v", "-map", "[a]"],
          ...["-c:v", "copy", "-c:a", "pcm_f32le", unlevelled],
        ],
        `mix ${target}'s sound`,
        (s) => finish?.(0.2 + (0.3 * s) / length),
      );
      loud = levelledNote(await level(unlevelled, target, part(finish, 0.5, 1), options.loudness));
    } else {
      await ffmpeg(
        ["-i", joined, "-map", "0", "-c", "copy", "-movflags", "+faststart", target],
        `save ${target}`,
      );
    }
    made = true;
    only?.began((whole[0] as Placed).at);
    const kept = keep ? `, ${reused} of ${runs.length} segments reused` : "";
    return `${target} (${fineClock(length * 1000)})${loud}${kept}${cues.length ? ", captions drawn on the picture" : ""}${unloaded(drawn)}`;
  } finally {
    if (!made && target) rmSync(target, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
