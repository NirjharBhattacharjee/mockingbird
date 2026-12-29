import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { MusicParams } from "@mockingbird/motion";
import type { compile } from "@mockingbird/timeline";
import { renameOver } from "@mockingbird/timeline";
import { clearBeside } from "@mockingbird/video";
import { clock } from "../clock.ts";
import { hit } from "../install/cache.ts";
import { MOTION_MAX_SECONDS, needChrome, sandboxed } from "../motion/run.ts";
import { mockingbirdHome, requireFile } from "../runtime.ts";
import { LIMIT, LUFS, levelGain, loudness, MAX_GAIN } from "./loudness.ts";
import type { Sound } from "./mix.ts";
import { outputFor } from "./output.ts";
import { ffmpeg } from "./run.ts";
import { stampFolder } from "./stamp.ts";

/**
 * The engine's code that shapes a bed's bytes (this file's levelling, the
 * loudness meter, the code that plays a generator), so a bed made by older
 * code isn't used again (#759). Same idea as the segment cache's ENGINE stamp.
 */
// ponytail: these files, not everything they import; add any whose change goes unnoticed.
export const bedCode = (
  files = [
    import.meta.path,
    join(import.meta.dir, "loudness.ts"),
    Bun.resolveSync("@mockingbird/motion", import.meta.dir).replace(/index\.ts$/, "music.ts"),
  ],
) => {
  const hash = createHash("sha256");
  for (const f of files) hash.update(readFileSync(f));
  return hash.digest("hex");
};
const BED_CODE = bedCode();

/** The rate every generated track is made at. */
const MUSIC_RATE = 48000;

/**
 * Music written as code: the generator module `script` played into an
 * OfflineAudioContext in the pinned Chrome, sandboxed like `motion`, and
 * saved as a WAV at `out` brought to LUFS through LIMIT, like everything
 * mockingbird makes. The same arguments make the same track, to the last
 * bits: Chrome sums a node's inputs in an order that varies between runs.
 */
export async function music(
  script: string,
  out: string,
  params: Omit<MusicParams, "sampleRate">,
): Promise<string> {
  requireFile(script, "Generator");
  if (!/\.m?js$/i.test(script)) throw new Error(`A generator is a .js module; got ${script}`);
  if (!/\.wav$/i.test(out)) throw new Error(`out must be a .wav file; got ${out}`);
  const chrome = needChrome();
  const target = outputFor(out, out, false);
  const started = performance.now();
  await clearBeside(dirname(target));
  const work = mkdtempSync(join(dirname(target), ".mockingbird-music-"));
  let reached = LUFS;
  try {
    const raw = join(work, "raw.wav");
    await sandboxed(
      { music: true, script, chrome, out: raw, params: { ...params, sampleRate: MUSIC_RATE } },
      "the generator",
    );
    if (!((await loudness(raw)) > -70)) throw new Error(`${script} made silence.`);
    // levelGain's one correction falls short on music with big hits (cinematic
    // drums: -14.9 LUFS). A bed is short, so measure through the limiter once more.
    let gain = (await levelGain(raw)).db;
    gain = Math.min(MAX_GAIN, gain + LUFS - (await loudness(raw, `volume=${gain}dB,${LIMIT},`)));
    const levelled = join(work, "levelled.wav");
    await ffmpeg(
      ["-i", raw, "-af", `volume=${gain.toFixed(2)}dB,${LIMIT}`, "-c:a", "pcm_s16le", levelled],
      `bring ${target} to ${LUFS} LUFS`,
    );
    reached = await loudness(levelled);
    renameOver(levelled, target);
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const took = ((performance.now() - started) / 1000).toFixed(1);
  return `${target} (${clock(params.duration * 1000)}, 48 kHz stereo, ${reached.toFixed(1)} LUFS), made in ${took} s`;
}

/**
 * A project's generated sounds made into WAVs (#170), each as long as the
 * video from where it starts, and kept under ~/.mockingbird/cache/music/ by
 * the generator's folder of modules and its arguments, so a render after an
 * edit doesn't generate the same bed again.
 */
export async function beds(
  cut: ReturnType<typeof compile>,
  log: (m: string) => void,
): Promise<(Sound & { path: string })[]> {
  const out: (Sound & { path: string })[] = [];
  for (const { generator: g, path: file, ...rest } of cut.sounds) {
    if (!g) {
      out.push({ ...rest, path: file ?? "" });
      continue;
    }
    const script = requireFile(g.generator, "Generator");
    const params = {
      // As long as asked (a bed under just the intro), never past the video's end (#266).
      duration: Math.min(
        MOTION_MAX_SECONDS,
        g.length ?? Number.POSITIVE_INFINITY,
        // Longer by what a trim skipped into it, so it still lasts to the end.
        Math.max(1, Math.round((cut.length - rest.at + (rest.skip ?? 0)) * 1000) / 1000),
      ),
      seed: g.seed ?? 1,
      tempo: g.tempo,
      key: g.key,
      energy: g.energy,
    };
    // The generator imports its neighbours (lib.js, lib/harmony.js), so all of them are in the key.
    const hash = createHash("sha256").update(JSON.stringify([2, params, BED_CODE]));
    stampFolder(hash, dirname(script), (f) => /\.m?js$/i.test(f));
    hash.update(basename(script));
    const wav = join(mockingbirdHome(), "cache", "music", `${hash.digest("hex").slice(0, 32)}.wav`);
    if (hit(wav)) {
      log(`${basename(script)}: reusing the bed made before`);
    } else {
      mkdirSync(dirname(wav), { recursive: true });
      log(`${basename(script)}: generating ${params.duration.toFixed(1)} s of music`);
      // Made under a temp name and renamed when whole: music() claims its out
      // file at the start, and another render would mix that empty file.
      const part = `${wav.slice(0, -4)}.${process.pid}-${randomUUID()}.part.wav`;
      try {
        await music(script, part, params);
        renameSync(part, wav);
      } catch (error) {
        // A generator that schedules every note up front takes time that grows with the square of the length (#272).
        if (/didn't answer/.test(String(error))) {
          throw new Error(
            `${basename(script)} couldn't make ${params.duration.toFixed(0)} s of music in time. If it schedules every note up front, wrap each bar in lib.js's \`soon\` so it's made as it plays. Or give the sound a \`length\` (just the part that needs music), or make a shorter bed with \`music\` and \`loop\` it. (${(error as Error).message})`,
          );
        }
        throw error;
      } finally {
        rmSync(part, { force: true });
      }
    }
    out.push({ ...rest, path: wav });
  }
  return out;
}
