import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "@mockingbird/motion/children";
import { outTimes, PROGRESS } from "./progress.ts";

/** Starts a program the client can cancel with its call (#729). */
export { spawn };

/**
 * How ffmpeg rounds where a graph's `scale` says nothing of its own, and where ffmpeg puts one in
 * itself: to lay a BT.709 picture over a BT.601 or untagged one, say. As it comes, each of those
 * made the picture 2 levels darker on ffmpeg 8.0, and its colours a level off on any (#1305).
 */
const EXACT = "sws_flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp;";

/**
 * ffmpeg's `-filter_complex graph`, read from a file in `dir`: 100 clips make
 * a graph longer than a Windows command line can be (32,767 characters, #202).
 */
export function graphFile(graph: string, dir: string, name = "graph"): string[] {
  const file = join(dir, `${name}.txt`);
  writeFileSync(file, EXACT + graph);
  // `-/option file` arrived in ffmpeg 7.0; 6.x (Ubuntu 24.04's) only knows
  // -filter_complex_script, which newer releases dropped (9.0 has none).
  return [ffmpegMajor() >= 7 ? "-/filter_complex" : "-filter_complex_script", file];
}

/** The system ffmpeg's major version, read once; 99 for a git build, which is newer than any release. */
let major: number | undefined;
export const ffmpegMajor = () => {
  major ??= (() => {
    const r = Bun.spawnSync(["ffmpeg", "-hide_banner", "-version"], { stderr: "ignore" });
    const n = Number(r.stdout.toString().match(/^ffmpeg version n?(\d+)\./)?.[1]);
    return Number.isFinite(n) && n > 0 ? n : 99;
  })();
  return major;
};

/** Runs ffmpeg with `args`, throwing its error output if it fails. */
export async function ffmpeg(
  args: string[],
  what: string,
  heard?: (s: number) => void,
): Promise<void> {
  const flags = ["-nostdin", "-y", "-loglevel", "error", ...(heard ? PROGRESS : [])];
  const proc = spawn(["ffmpeg", ...flags, ...args], { stderr: "pipe" });
  if (heard) await outTimes(proc.stdout, heard);
  if ((await proc.exited) !== 0) {
    const said = (await new Response(proc.stderr).text()).trim();
    // Killed, as when the system is out of memory, it says nothing itself.
    throw new Error(
      `ffmpeg couldn't ${what}: ${said || (proc.signalCode ? `it was stopped (${proc.signalCode})` : "")}`,
    );
  }
}
