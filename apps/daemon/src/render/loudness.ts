import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { TRACK } from "@mockingbird/audio";
import { inBatches } from "./batch.ts";
import { graphFile, spawn } from "./run.ts";

/** The loudness Shorts, Reels, TikTok and YouTube play at: EBU R128 integrated, in LUFS. */
export const LUFS = -14;

/** What the finished sound is brought to: a target in LUFS, or "off" for the loudness it's mixed at (#977). */
export type Target = number | "off";

/**
 * Holds peaks under -1.5 dBTP, oversampled 4x so the peaks between samples
 * are caught too, as a true-peak meter reads them. It limits at -2 dB, since
 * encoding to AAC afterwards adds about 0.3 dB to the peaks.
 *
 * alimiter holds all of the sound back by its attack, 959 samples at 192 kHz
 * (#1218). They're cut from the front again, and as many added at the end so
 * the last ones come out. alimiter's own `latency` option does the same, but
 * an older ffmpeg doesn't have it.
 */
export const LIMIT =
  "aresample=192000,apad=pad_len=959,alimiter=limit=-2dB:level=false:attack=5:release=50,atrim=start_sample=959,asetpts=PTS-959/SR/TB,aresample=48000";

/** The most gain `level` adds: past it is mostly the noise floor of a near-silent file. */
export const MAX_GAIN = 30;

/** Under this a source is taken as having no speech, and `levelGains` leaves it alone. */
const SKIP_UNDER = -60;

/** The gain to bring `measured` to `target`, to 0.1 dB: what is applied and what is clamped are both this. */
function neededDb(target: number, measured: number): number {
  return Math.round((target - measured) * 10) / 10;
}

/** The last ten lines of a failed ffmpeg's log, which carries its whole info log without `-loglevel error`. */
function tail(said: string): string {
  return said.trim().split("\n").slice(-10).join("\n");
}

/**
 * The gain that brings each source among `paths` to `target` LUFS (#265),
 * measured once a source, kept within 30 dB either way. A source with no
 * sound, or silence, gets none.
 */
export async function levelGains(
  paths: string[],
  target: number,
  measure: (path: string) => Promise<number>,
): Promise<Map<string, { measured: number; db: number }>> {
  const out = new Map<string, { measured: number; db: number }>();
  // ponytail: measured every render; cache by path and mtime if long projects make it slow.
  const unique = [...new Set(paths)];
  const all: number[] = [];
  // Each is a whole ebur128 pass over its source, four at a time (#330).
  await inBatches(unique, 4, async (path, i) => {
    all[i] = await measure(path);
  });
  for (const [i, path] of unique.entries()) {
    const measured = all[i] as number;
    // No speech to level (silence, or a card with no sound): boosting it would only raise the hiss.
    if (!Number.isFinite(measured) || measured < SKIP_UNDER) continue;
    out.set(path, {
      measured,
      db: Math.max(-MAX_GAIN, Math.min(MAX_GAIN, neededDb(target, measured))),
    });
  }
  return out;
}

/**
 * What `levelGains` couldn't do for render's result (#359): the sources it
 * skipped as silent and those the 30 dB cap kept from `target`. Empty if none.
 */
export function levelNote(
  paths: string[],
  gains: Map<string, { measured: number; db: number }>,
  target: number,
): string {
  const used = [...new Set(paths)];
  const skipped = used.filter((p) => !gains.has(p)).map((p) => basename(p));
  const capped = used
    .flatMap((p) => {
      const g = gains.get(p);
      return g ? [[p, g] as const] : [];
    })
    .filter(([, g]) => Math.abs(neededDb(target, g.measured)) > MAX_GAIN)
    .map(
      ([p, g]) =>
        `${basename(p)} (${g.measured.toFixed(1)} LUFS, ${g.db > 0 ? "+" : ""}${g.db} dB)`,
    );
  return [
    skipped.length ? `level skipped ${skipped.join(", ")}: silent or under ${SKIP_UNDER} LUFS` : "",
    capped.length ? `level gain clamped at 30 dB for ${capped.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/** `file`'s integrated loudness in LUFS, through `filter` first if given. */
export async function loudness(file: string, filter = ""): Promise<number> {
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-nostats", "-i", file, "-map", `0:${TRACK}`],
      ...["-af", `${filter}ebur128=framelog=quiet`, "-f", "null", "-"],
    ],
    { stderr: "pipe" },
  );
  const said = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0) throw new Error(`ffmpeg couldn't measure ${file}: ${tail(said)}`);
  return integrated(said);
}

/** The integrated loudness in an ebur128 log: its summary's "I:" line, the last one. */
export function integrated(said: string): number {
  const found = [...said.matchAll(/^\s*I:\s+(-?[\d.]+|-inf) LUFS/gm)].at(-1)?.[1];
  return found === undefined || found === "-inf" ? -Infinity : Number(found);
}

/**
 * The gain, in dB, that brings `file`'s sound to `target` LUFS through LIMIT. The
 * limiter takes a little loudness off as it holds the peaks, so the sound is
 * measured as it is, then again through the limiter, and the gain corrected
 * once: within about half a dB (#127). Silence gets none. `clamped` if
 * MAX_GAIN held it short.
 */
export async function levelGain(
  file: string,
  target = LUFS,
): Promise<{ db: number; measured: number; clamped: boolean }> {
  const measured = await loudness(file);
  if (!(measured > -70)) return { db: 0, measured, clamped: false };
  const first = Math.min(MAX_GAIN, target - measured);
  const after = await loudness(file, `volume=${first}dB,${LIMIT},`);
  const wanted = first + target - after;
  return {
    db: Math.min(MAX_GAIN, wanted),
    measured,
    clamped: Math.round(wanted * 10) / 10 > MAX_GAIN,
  };
}

/** The loudness `level` found and reached, for render's result (#359). */
export type Levelled = { measured: number; reached: number; clamped: boolean; off?: boolean };

/**
 * `file` (render's or motion's, its sound not yet levelled) saved as the MP4
 * `out` with its sound at `target` and its peaks held by LIMIT, which is all "off" does. The picture and
 * any subtitles are copied, not encoded again. The loudness reached is
 * measured in the same pass, after the limiter. `step` hears how far it is,
 * 0 to 1: the two measuring passes, then the one that writes `out`.
 */
export async function level(
  file: string,
  out: string,
  step?: (fraction: number) => void,
  target: Target = LUFS,
): Promise<Levelled> {
  const off = target === "off";
  const { db, measured, clamped } = off
    ? { db: 0, measured: 0, clamped: false }
    : await levelGain(file, target);
  step?.(0.6);
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-y", "-hide_banner", "-nostats", "-i", file],
      ...["-map", "0", "-c", "copy", "-c:s", "mov_text"],
      ...["-af", `volume=${db.toFixed(2)}dB,${LIMIT},ebur128=framelog=quiet`],
      // FFmpeg's default twoloop AAC coder can overshoot hard-limited mono transients by >3 dB
      // past 0 dBFS; `-aac_coder fast` at 192k keeps true peaks within ~0.2 dB of LIMIT (-2 dB).
      ...["-c:a", "aac", "-aac_coder", "fast", "-b:a", "192k", "-movflags", "+faststart", out],
    ],
    { stderr: "pipe" },
  );
  const said = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0) {
    throw new Error(
      `ffmpeg couldn't ${off ? "save" : "bring"} ${out}'s sound${off ? "" : ` to ${target} LUFS`}: ${tail(said)}`,
    );
  }
  step?.(1);
  const reached = integrated(said);
  return off ? { measured: reached, reached, clamped, off } : { measured, reached, clamped };
}

/** How `level` went, as a clause for render's result. */
export function levelledNote({ measured, reached, clamped, off }: Levelled): string {
  if (!(measured > -70)) return ", no sound loud enough to level";
  if (off) return `, sound left at ${reached.toFixed(1)} LUFS`;
  const sound = `sound ${measured.toFixed(1)} LUFS, brought to ${reached.toFixed(1)} LUFS`;
  return clamped ? `, ${sound} (gain clamped at +${MAX_GAIN} dB)` : `, ${sound}`;
}

/**
 * The gain in dB that brings the speech to LUFS before sounds are mixed
 * under it (#212). Without it, a quiet recording (-31 LUFS is common) never
 * reaches the duck's threshold, and music at a given volume sits far above
 * it until `level` raises the whole mix. `input` is ffmpeg's inputs and
 * `streams` the speech in them, joined in order. 0 for silence.
 */
export async function speechGain(input: string[], streams: string[]): Promise<number> {
  if (!streams.length) return 0;
  // A stream is an input's label ("[0:a]") or a chain ending in its own label.
  const labels = streams.map((s) => s.match(/\[[^\]]+\]$/)?.[0] ?? s);
  const chains = streams.filter((s, i) => s !== labels[i]);
  const graph = [
    ...chains,
    `${labels.join("")}concat=n=${streams.length}:v=0:a=1,ebur128=framelog=quiet`,
  ].join(";");
  // From a file, as the render's graph is: a hundred clips' chains are longer than a Windows command line.
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-speech-"));
  let said: string;
  try {
    const proc = spawn(
      ["ffmpeg", "-nostdin", "-nostats", ...input, ...graphFile(graph, dir), "-f", "null", "-"],
      { stderr: "pipe" },
    );
    said = await new Response(proc.stderr).text();
    if ((await proc.exited) !== 0)
      throw new Error(`ffmpeg couldn't measure the speech: ${said.trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const lufs = integrated(said);
  return lufs > -70 ? Math.min(MAX_GAIN, LUFS - lufs) : 0;
}
