import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CaptionStyle, type Cue, drawCaptions, hanOrder, lineOf } from "@mockingbird/captions";
import { noNetwork } from "@mockingbird/motion/sandbox";
import { captionFonts, unloaded } from "../captions/burn.ts";
import { fineClock } from "../clock.ts";
import type { Effect } from "../effects/catalog.ts";
import { type Grid, probe } from "../inspect/probe.ts";
import { hit } from "../install/cache.ts";
import { findChrome } from "../install/chrome.ts";
import { mockingbirdHome, spokenLanguage } from "../runtime.ts";
import { sameSound } from "./batch.ts";
import { onFrames, seekClips, timeline } from "./camera.ts";
import { renderGraph } from "./graph.ts";
import { level, levelledNote, speechGain } from "./loudness.ts";
import { mixGraph, type Sound } from "./mix.ts";
import { outputFor } from "./output.ts";
import { inPieces } from "./pieces.ts";
import { DRAWING, ENCODING, type Fraction, part } from "./progress.ts";
import { ffmpeg, graphFile } from "./run.ts";
import { ENGINE, lineCache, segments } from "./segments.ts";
import { fontStamps, stamp, stampFiles } from "./stamp.ts";
import type { Area, Insert, Look, Shaped, Text } from "./types.ts";

/** Files ffmpeg reads as one still picture, which then has to be repeated to last. */
export const STILL = /\.(png|jpe?g|webp|heic|bmp|tiff?)$/i;

/**
 * How long a cached segment runs: from the `.seconds` file beside it, or
 * probed and written there for next time, as for a segment cached before
 * the file was kept (#329).
 */
async function segmentSeconds(file: string): Promise<number> {
  const kept = file.replace(/\.mkv$/, ".seconds");
  const stored = existsSync(kept) ? Number(readFileSync(kept, "utf8")) : Number.NaN;
  if (Number.isFinite(stored) && stored > 0) return stored;
  const { seconds } = await probe(file, { grid: false });
  // Its own temp name then a rename, as the .mkv is, so a reader never sees half a file.
  const tmp = `${kept}.${process.pid}-${randomUUID()}.part`;
  writeFileSync(tmp, String(seconds));
  renameSync(tmp, kept);
  return seconds;
}

/**
 * An insert as a segment starting at `t0` shows it: the frames before that
 * are hidden, as a trim hides them, so its picture, moves and path go on from
 * where the segment before left them.
 */
function playOn<T extends { start: number; end: number } & Look>(x: T, t0: number, fps: number): T {
  const hidden = Math.round((t0 - onFrames(x, fps).start) * fps - 0.5) / fps;
  if (hidden <= 0) return x;
  const path = x.box?.path?.map((p) => ({ ...p, at: p.at - hidden }));
  return {
    ...x,
    trimmed: (x.trimmed ?? 0) + hidden,
    ...(x.box && path && { box: { ...x.box, path } }),
  };
}

/** A draft's picture: the finished one at half the size, captions and all. */
export const SMALL = "scale=trunc(iw/4)*2:trunc(ih/4)*2,setsar=1";

/**
 * A project's render from segments kept under ~/.mockingbird/cache/segments/
 * (#165), or a draft's under cache/segments-draft/ (#587): each run of clips from `segments`, a long clip in pieces (#567), is rendered with the captions,
 * texts and inserts over it, keyed by all of those, the look and the engine,
 * so an edit renders again only the segments it touches. The segments are
 * joined without encoding again, then the sounds are mixed and levelled over
 * the whole video. Undefined, having made nothing, if the captions or texts
 * can't be drawn as pictures here: render's own way handles those.
 */
export async function segmented(
  path: string,
  whole: Shaped[],
  {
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
    progress,
    grid,
  }: {
    progress?: Fraction;
    /** Where a clip's source has its frames, to cut it in pieces. */
    grid?: (c: Shaped) => Grid | undefined;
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
    inserts: (Insert & { sdr?: string })[];
    adjust: { from: number; to: number; effects: Effect[] }[];
    sounds: (Sound & { path: string })[];
    out?: string;
    named: string;
    kind: string;
    /** Each segment encoded as a draft is, at half the size. */
    draft?: boolean;
  },
): Promise<string | undefined> {
  const clips = inPieces(whole, fps, grid ?? (() => undefined));
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-segments-"));
  let target: string | undefined;
  let made = false;
  try {
    const lines = [...cues.map((c) => c.text), ...texts.map(lineOf)];
    const [width, height] = (split ? "1080x1920" : size).split("x").map(Number);
    const chrome = lines.length ? findChrome() : undefined;
    const wrap = noNetwork();
    const fonts = captionFonts(style, texts);
    const language = spoken ?? spokenLanguage();
    // Which shapes Han characters take: in the segment key, since it changes what's drawn.
    const han = hanOrder(language, lines);
    const drawn = lines.length
      ? await drawCaptions(lines, dir, width ?? 1080, height, {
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
    const images = drawn.files;
    const layers = [
      ...cues.map(({ start, end }) => ({ start, end, y: captionsY })),
      ...texts.map(({ from, to, y }) => ({ start: from, end: to, y, held: true })),
    ].map((l, i) => ({ ...l, image: images[i] as string, text: lines[i] }));
    const put = inserts.map(({ from, to, ...rest }) => ({ ...rest, start: from, end: to }));
    const adjusted = adjust.map(({ from, to, effects }) => ({ start: from, end: to, effects }));
    const { starts, length } = timeline(clips);
    const encoded = (s: number) => progress?.(DRAWING + (s / length) * (ENCODING - DRAWING));
    const cache = join(mockingbirdHome(), "cache", draft ? "segments-draft" : "segments");
    mkdirSync(cache, { recursive: true });
    // A segment never cuts through an insert or an adjustment layer.
    const runs = segments(clips, [...inserts, ...adjust]);
    // ponytail: one segment at a time, since each is timed from the ones before; a first render is ~10% slower than one pass. Render the segments with nothing over them in parallel if that matters.
    const files: string[] = [];
    let reused = 0;
    // Where this segment starts in the joined video: concat puts each file after
    // the ones before by their length, sound included, which rounding to whole
    // frames leaves a little off the timeline's time.
    let t0 = 0;
    for (const [a, b] of runs) {
      const part = clips.slice(a, b);
      const t1 = t0 + (b < clips.length ? (starts[b] as number) : length) - (starts[a] as number);
      // What lies over this segment, timed from its first frame; a frame to spare at its end.
      // Its frames are the whole video's, found before t0, a little off a frame, is taken away.
      const over = <T extends { start: number; end: number }>(xs: T[]) =>
        xs
          .map((x) => onFrames(x, fps))
          .filter((x) => x.start < t1 + 1 / fps && x.end > t0)
          .map((x) => ({ ...x, start: Math.max(0, x.start - t0), end: x.end - t0 }));
      const laid = over(layers);
      // segments() keeps an insert in one piece by the timeline's times, but the frames can fall a
      // little off those. One that began before this segment plays on here, not from its start.
      const shown = over(put.map((x) => playOn(x, t0, fps)));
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
      if (hit(file)) {
        reused++;
        t0 += await segmentSeconds(file);
        encoded(t0);
        continue;
      }
      // Its own temp name, so two renders of the same segment don't write one file.
      const tmp = join(cache, `${key}.${process.pid}-${randomUUID()}.part.mkv`);
      try {
        await ffmpeg(
          [
            ...seekClips(path, part),
            ...laid.flatMap((l) => ["-i", l.image]),
            ...shown.flatMap((s) => [...(STILL.test(s.path) ? ["-loop", "1"] : []), "-i", s.path]),
            ...graphFile(
              `${renderGraph(part, {
                audio,
                size,
                fps,
                split,
                overlays: laid,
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
          ],
          `render clips ${a + 1}-${b} of ${named}`,
          (s) => encoded(t0 + s),
        );
        renameSync(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
      t0 += await segmentSeconds(file);
    }
    const list = join(dir, "segments.txt");
    // Each segment has its own clips' sound format. Converted here, not in the cache: a stereo clip
    // added to a mono project then redraws no picture, and a file is only written again (#836).
    const ready = audio ? await sameSound(files, dir) : files;
    writeFileSync(list, ready.map((f) => `file '${f.replaceAll("'", "'\\''")}'`).join("\n"));
    const joined = join(dir, "joined.mkv");
    await ffmpeg(
      ["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined],
      `join ${named}'s segments`,
    );
    // The converted copies aren't needed now, and a long edit's can come to hundreds of MB.
    for (const f of ready) if (!files.includes(f)) rmSync(f, { force: true });
    // Then the sound mixed and levelled: ~1 s of a 75 s draft.
    const finish = part(progress, ENCODING, 1);
    finish?.(0.2);
    target = outputFor(named, out, false, kind);
    let loud = "";
    if (audio || sounds.length) {
      const unlevelled = join(dir, "unlevelled.mkv");
      const gain = audio && sounds.length ? await speechGain(["-i", joined], ["[0:a]"]) : 0;
      const graph = [
        ...(audio ? ["[0:a]anull[speech]"] : []),
        ...mixGraph(sounds, { speech: audio, length, first: 1, gain }),
      ].join(";");
      await ffmpeg(
        [
          "-i",
          joined,
          ...sounds.flatMap((s) => [...(s.loop ? ["-stream_loop", "-1"] : []), "-i", s.path]),
          ...["-filter_complex", graph, "-map", "0:v", "-map", "[a]"],
          ...["-c:v", "copy", "-c:a", "pcm_f32le", unlevelled],
        ],
        `mix ${target}'s sound`,
        (s) => finish?.(0.2 + (0.3 * s) / length),
      );
      loud = levelledNote(await level(unlevelled, target, part(finish, 0.5, 1)));
    } else {
      await ffmpeg(
        ["-i", joined, "-map", "0", "-c", "copy", "-movflags", "+faststart", target],
        `save ${target}`,
      );
    }
    made = true;
    const kept = `${reused} of ${runs.length} segments reused`;
    return `${target} (${fineClock(t0 * 1000)})${loud}, ${kept}${cues.length ? ", captions drawn on the picture" : ""}${unloaded(drawn)}`;
  } finally {
    if (!made && target) rmSync(target, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
