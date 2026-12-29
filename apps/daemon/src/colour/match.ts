/**
 * A reference match from files (#561, docs/COLOUR.md §8): reads the
 * reference's shots and the clip through `inspect/samples.ts`, runs
 * `matchSamples`, and saves the LUT it makes to the library. `color_match`
 * and the colour tab's Match call it.
 */
import {
  correction,
  GRADE_DEFAULTS,
  type Grade,
  type MatchOptions,
  type MatchResult,
} from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { matchSamples } from "@mockingbird/grade/match";
import { spawn } from "@mockingbird/motion/children";
import { LOOKS, userLuts } from "../guide.ts";
import { probe } from "../inspect/probe.ts";
import { samples } from "../inspect/samples.ts";
import { parseScenes } from "../inspect/scenes.ts";
import { seekable } from "../inspect/stream.ts";
import { fewThreads, sideBySide } from "../inspect/threads.ts";
import { saveLut } from "./library.ts";

/** A file and, for a video, the stretch of it to read. */
export type Source = { path: string; from?: number; to?: number };

export type MatchRequest = {
  reference: Source;
  clip: Source;
  /** The clip's grade now; the identity if it has none. */
  base?: Grade;
  options?: Partial<MatchOptions>;
  /** The folder the match's LUT is saved in: the library if not given. */
  luts?: string;
};

/**
 * A file `matchFiles` couldn't read, with the whole reason as its message.
 * `why` is set when the file itself is fine: it's only sound, or the stretch
 * asked for starts after it ends.
 */
export class Unreadable extends Error {
  constructor(
    readonly path: string,
    cause: Error,
    readonly why?: "sound" | "past",
  ) {
    super(cause.message, { cause });
  }
}

/** Says, from what ffprobe found, that there's no picture to read in `source`. */
async function pictured({ path, from = 0 }: Source): Promise<void> {
  const { video, seconds } = await probe(await seekable(path), { grid: false });
  if (!video) throw new Unreadable(path, new Error(`${path} has no picture.`), "sound");
  // A still has no length to be past.
  if (seconds > 0.1 && from >= seconds) {
    throw new Unreadable(
      path,
      new Error(`${path} ends at ${seconds} s, before ${from} s.`),
      "past",
    );
  }
}

/** `read`, its failure naming `path`; the system's own, such as no ffmpeg, isn't the file's. */
const reading = <T>(path: string, read: Promise<T>) =>
  read.catch((e) => {
    const own = e instanceof Unreadable || !(e instanceof Error) || "code" in e;
    if (own) throw e;
    // ffprobe read it, so a stretch with no frames starts at or after its last one.
    throw new Unreadable(path, e, e.message.startsWith("No frames in ") ? "past" : undefined);
  });

/** Most frames read from the reference and from the clip. */
const REFERENCE_FRAMES = 60;
const CLIP_FRAMES = 30;

/** The reference's cut times in seconds, by ffmpeg's `scdet` at threshold 10 as `scenes` runs it; none for a still. */
async function cuts({ path, from = 0, to }: Source): Promise<number[]> {
  const file = await seekable(path);
  const info = await probe(file);
  if (!(info.seconds > 0.1)) return [];
  const end = Math.min(to ?? info.seconds, info.seconds);
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-nostats", ...fewThreads()],
      ...["-ss", String(from), "-t", String(end - from)],
      ...["-i", file, "-an", "-vf", "scale=-2:180,scdet=threshold=10", "-f", "null", "-"],
    ],
    { stderr: "pipe" },
  );
  const [log, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0)
    throw new Error(
      `ffmpeg couldn't look for cuts in ${path}: ${log.trim().split("\n").slice(-3).join("\n")}`,
    );
  return parseScenes(log, from).map((c) => c.at);
}

/**
 * Matches `clip` to `reference`: up to 60 reference frames spread over its
 * shots, 30 of the clip read through `base`'s correction (input, exposure,
 * temperature, tint). A LUT the match makes is saved under the name the
 * result's `grade.lut` gives, in `r.luts` or the library.
 */
export async function matchFiles(r: MatchRequest): Promise<MatchResult & { lutPath?: string }> {
  const base = r.base ?? GRADE_DEFAULTS;
  const both = () =>
    Promise.all([
      reading(
        r.reference.path,
        pictured(r.reference).then(async () => {
          const c = await cuts(r.reference);
          return samples(r.reference.path, {
            from: r.reference.from,
            to: r.reference.to,
            frames: REFERENCE_FRAMES,
            cuts: c,
          });
        }),
      ),
      reading(
        r.clip.path,
        pictured(r.clip).then(() =>
          samples(r.clip.path, {
            from: r.clip.from,
            to: r.clip.to,
            frames: CLIP_FRAMES,
            asLog: base.input !== "rec709",
            // 16-bit RGB, as the reference is read: ending on 8-bit 4:2:0 put steps in the fitted LUT.
            filter: graded(correction(base), LOOKS, { luts: userLuts(), rgb: true }),
          }),
        ),
      ),
    ]);
  const [reference, clip] = await sideBySide(2, both);
  const result = matchSamples(reference, clip, base, r.options);
  if (!(result.cube && result.grade.lut)) return result;
  return { ...result, lutPath: saveLut(result.grade.lut, result.cube, r.luts ?? userLuts()) };
}
