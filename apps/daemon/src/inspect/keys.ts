/** Seconds read past a span's end, so a keyframe inside it has the packets after it read too. */

import { spawn } from "@mockingbird/motion/children";

const PAST = 1;

const num = (n: number) => String(Number(n.toFixed(6)));

/**
 * The stretches of a file to read packets from, as ffprobe's
 * `-read_intervals`: each span (seconds from the file's start, which is at
 * `start` in the file's own time) to `PAST` after its end, sorted, and
 * overlapping ones merged so no packet is read twice.
 */
export function intervals(spans: { from: number; to: number }[], start = 0): string {
  const merged: [number, number][] = [];
  for (const { from, to } of [...spans].sort((p, q) => p.from - q.from)) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to + PAST);
    else merged.push([from, to + PAST]);
  }
  // A tiny bound prints as 1e-17 or -6.9e-18, which ffprobe refuses: round it first.
  return merged.map(([a, b]) => `${num(start + a)}%${num(start + b)}`).join(",");
}

/**
 * The keyframes of `path`'s picture that a copy can start at, as frame
 * numbers at `fps` from the file's start: each one starts a closed group
 * (no picture after it in decode order shows before it), and every packet
 * sits on a whole frame, so a copied stretch keeps the output's rate.
 * Empty if the frames aren't evenly `fps` apart. Only the packets in
 * `spans` (seconds from the file's start) are read, not the whole file
 * (#327): an open group's leading pictures come right after its keyframe
 * in decode order, so a keyframe in a span is judged from what's read.
 */
export async function copyKeys(
  path: string,
  fps: number,
  spans: { from: number; to: number }[],
): Promise<number[]> {
  if (!spans.length) return [];
  const read = async (start: number) => {
    const proc = spawn(
      [
        ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
        ...["-read_intervals", intervals(spans, start)],
        ...["-show_entries", "packet=pts_time,flags:format=start_time", "-of", "csv=p=0", path],
      ],
      { stderr: "ignore" },
    );
    const lines = (await new Response(proc.stdout).text()).trim().split("\n");
    return (await proc.exited) === 0 ? lines : undefined;
  };
  let lines = await read(0);
  // Packets in decode order, then the format's start time last. Nearly every
  // file starts at 0; one that doesn't is read again with the spans moved there.
  const start = Number(lines?.at(-1)) || 0;
  if (start) lines = await read(start);
  if (!lines) return [];
  lines.pop();
  const packets = lines.map((l) => {
    const [pts = "", flags = ""] = l.split(",");
    return { at: (Number(pts) - start) * fps, key: flags.startsWith("K") };
  });
  if (packets.some((p) => !Number.isFinite(p.at) || Math.abs(p.at - Math.round(p.at)) > 0.01))
    return [];
  const keys = new Set<number>();
  packets.forEach((p, i) => {
    if (!p.key) return;
    // A leading picture (an open group) shows before its keyframe but is decoded after it.
    let open = false;
    for (let j = i + 1; j < packets.length && !packets[j]?.key; j++) {
      if ((packets[j]?.at ?? 0) < p.at) open = true;
    }
    if (!open) keys.add(Math.round(p.at));
  });
  return [...keys].sort((a, b) => a - b);
}
