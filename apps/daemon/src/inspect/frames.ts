import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clock } from "../clock.ts";
import { requireFile } from "../runtime.ts";
import { toSdrFor } from "./hdr.ts";
import { probe, quoted } from "./probe.ts";

/**
 * Stills this many seconds apart or closer come from one ffmpeg reading the
 * stretch once; further apart, each still seeks to its time, so a long 4K
 * video isn't decoded end to end (#326). On 1080p, one pass was faster up
 * to about 9 s apart with 1 s groups of pictures and 30 s with 8 s groups;
 * 5 leaves room for footage that's slower to decode.
 */
export const DENSE = 5;

/**
 * The filters for one pass from `-ss from`, a still every `every` seconds:
 * each still is the first frame at or past its time, as a seek to it gives,
 * and leaves with its still's number as its timestamp, printed to `list`.
 */
export function oncePass(every: number, list: string): string {
  // ld(0) is the next still's number; each frame stores the one after its own time.
  const next = `floor((t+1e-6)/${every})+1`;
  return [
    `select='gte(t,ld(0)*${every}-1e-6)*st(0,${next})'`,
    `setpts='floor((T+1e-6)/${every})/TB'`,
    "settb=1",
    "metadata=add:still:1",
    `metadata=print:file=${quoted(list)}`,
  ].join(",");
}

/** ffmpeg, failing with what it said. */
async function ffmpeg(path: string, args: string[]) {
  const proc = Bun.spawn(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], { stderr: "pipe" });
  if ((await proc.exited) !== 0) {
    const why = (await new Response(proc.stderr).text()).trim();
    throw new Error(`ffmpeg couldn't read frames from ${path}: ${why}`);
  }
}

/**
 * Stills from a video, one every `every` seconds, as JPEGs in a new temp
 * folder; from `from` to `to` seconds if given.
 */
export async function frames(
  path: string,
  every: number,
  { from = 0, to }: { from?: number; to?: number } = {},
): Promise<string> {
  requireFile(path, "File");
  const source = await probe(path);
  if (!source.video) return `${path} has no video, only audio. \`transcribe\` reads it.`;
  // Stills from an HDR source as SDR, as render shows it, not flat and grey.
  const sdr = toSdrFor(source.transfer);
  const end = Math.min(to ?? source.seconds, source.seconds);
  const times: number[] = [];
  for (let t = from; t < end; t += every) times.push(t);
  if (!times.length) throw new Error(`No stills from ${from}s: ${path} is ${source.seconds}s.`);
  const dir = mkdtempSync(join(tmpdir(), "mockingbird-frames-"));
  const name = (i: number) => join(dir, `${String(i + 1).padStart(4, "0")}.jpg`);
  const scale = `${sdr ? `${sdr},` : ""}scale='min(1280,iw)':-2`;
  const made: number[] = [];
  try {
    if (every <= DENSE) {
      const list = join(dir, "stills.txt");
      await ffmpeg(path, [
        ...["-ss", String(from), "-t", String(end - from), "-i", path],
        ...["-vf", `${oncePass(every, list)},${scale}`, "-fps_mode", "passthrough"],
        // A fixed quality, what a seek's still gets from HD footage: left to itself,
        // the encoder lowers it still by still (55 KB to 19 KB over ten).
        ...["-q:v", "5", join(dir, "pass-%d.jpg")],
      ]);
      const numbers = existsSync(list)
        ? [...readFileSync(list, "utf8").matchAll(/ pts:(\d+)/g)].map((m) => Number(m[1]))
        : [];
      numbers.forEach((n, i) => {
        renameSync(join(dir, `pass-${i + 1}.jpg`), name(n));
        // A gap in the frames (a variable-rate recording) holds the stills
        // before it, as each one's seek would land on this same frame.
        for (let k = (made.at(-1) ?? -1) + 1; k < n; k++) {
          copyFileSync(name(n), name(k));
          made.push(k);
        }
        made.push(n);
      });
      rmSync(list, { force: true });
    } else {
      for (const [i, t] of times.entries()) {
        await ffmpeg(path, [
          ...["-hwaccel", "auto", "-ss", String(t), "-i", path],
          ...["-frames:v", "1", "-vf", scale, name(i)],
        ]);
        // A time in the last moments, after the final frame, gives no still.
        if (existsSync(name(i))) made.push(i);
      }
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return made.map((i) => `[${clock((times[i] as number) * 1000)}] ${name(i)}`).join("\n");
}
