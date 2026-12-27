/** The pictures the judges see of a clip: a sheet of 12 frames, and one frame at full size. */
import { rmSync } from "node:fs";

/** An agent made the file, so it's read as a video and nothing else: a list of other files isn't one. */
export const VIDEO = [
  ...["-protocol_whitelist", "file"],
  ...["-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"],
];

export async function run(args: string[]): Promise<string> {
  const proc = Bun.spawn(args, {
    ...{ stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    ...{ timeout: 5 * 60_000, killSignal: "SIGKILL" },
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (await proc.exited) throw new Error(`${args[0]}: ${err.trim().slice(-300)}`);
  return out;
}

/** How many frames of `clip` can be read, and how many a second. None for a file that isn't a video. */
export async function frames(clip: string): Promise<{ count: number; fps: number }> {
  const show = "stream=nb_read_frames,avg_frame_rate";
  const args = ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", show];
  try {
    const said = await run(["ffprobe", ...VIDEO, ...args, "-of", "json", clip]);
    const [stream] = JSON.parse(said).streams ?? [];
    const [a, b] = String(stream?.avg_frame_rate).split("/").map(Number) as [number, number];
    return { count: Number(stream?.nb_read_frames) || 0, fps: a / b || 24 };
  } catch {
    return { count: 0, fps: 24 };
  }
}

/** Which frames go in: 8 across the clip, 4 in a row at 24 a second, and the full-size one. */
export function pick({ count, fps }: { count: number; fps: number }) {
  const last = count - 1;
  const step = Math.max(1, Math.round(fps / 24));
  const from = Math.max(0, Math.floor(count / 2) - 2 * step);
  return {
    across: Array.from({ length: 8 }, (_, i) => Math.round((i * last) / 7)),
    inARow: Array.from({ length: 4 }, (_, i) => Math.min(last, from + i * step)),
    full: Math.min(last, Math.floor(count * 0.625)),
  };
}

const fit = (w: number, h: number) =>
  `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
const only = (list: number[]) => `select='${list.map((n) => `eq(n,${n})`).join("+")}'`;

/** Draws `<to>.jpg` and `<to>-full.jpg`. */
export async function pictures(clip: string, to: string): Promise<void> {
  const { across, inARow, full } = pick(await frames(clip));
  const small = fit(480, 270);
  const graph = [
    "[0:v]split=3[a][b][c]",
    `[a]${only(across)},${small},tile=4x2[top]`,
    `[b]${only(inARow)},${small},tile=4x1[low]`,
    "[top][low]vstack[sheet]",
    `[c]${only([full])},${fit(960, 540)}[full]`,
  ].join(";");
  for (const file of [`${to}.jpg`, `${to}-full.jpg`]) rmSync(file, { force: true });
  const jpg = ["-frames:v", "1", "-update", "1", "-q:v", "2"];
  await run([
    ...["ffmpeg", "-v", "error", "-nostdin", ...VIDEO, "-i", clip, "-filter_complex", graph],
    ...["-map", "[sheet]", ...jpg, `${to}.jpg`, "-map", "[full]", ...jpg, `${to}-full.jpg`],
  ]);
}
