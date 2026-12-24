/** The oldest ffmpeg mockingbird works with, and the one check for it (#1047). */
import { keptProbe } from "./probes.ts";

/**
 * Below 6.0 loudness can't be measured (`ebur128=framelog=quiet`), below 6.1
 * no off-grid draft proxy (`-enc_time_base demux`), and on 6.1 a render with
 * every effect deadlocks.
 */
export const FFMPEG_MIN = "7.0";

const HOW: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "`brew upgrade ffmpeg`",
  win32: "`winget upgrade Gyan.FFmpeg`",
  linux:
    "a newer release of your distribution (Ubuntu 25.04 and Debian 13 have 7.1), or a build from https://ffmpeg.org/download.html",
};

/**
 * What to say when `ffmpeg -version` printed an older one, or null. A nightly
 * (`N-118…`, `git-…`, a dated build) and text with no version are accepted:
 * only a plain `major.minor` is compared.
 */
export function ffmpegTooOld(output: string, platform = process.platform): string | null {
  const found = output.match(/^ffmpeg version n?(\d+)\.(\d+)(\.\d+)?/m);
  if (!found) return null;
  const [major, minor] = FFMPEG_MIN.split(".").map(Number) as [number, number];
  if (Number(found[1]) > major || (Number(found[1]) === major && Number(found[2]) >= minor))
    return null;
  const version = `${found[1]}.${found[2]}${found[3] ?? ""}`;
  return `ffmpeg ${version} is older than ${FFMPEG_MIN}, which mockingbird needs, so some tools will fail. For a newer one: ${HOW[platform] ?? HOW.linux}`;
}

/** ffmpegTooOld for the program at `ffmpeg`, asked once while that file is unchanged. */
export const ffmpegTooOldAsync = (ffmpeg: string) =>
  keptProbe(
    ffmpeg,
    async () => {
      try {
        const probe = Bun.spawn([ffmpeg, "-hide_banner", "-version"], {
          stdout: "pipe",
          stderr: "ignore",
          timeout: 10_000,
        });
        const out = new Response(probe.stdout).text();
        const ran = (await probe.exited) === 0;
        return { value: ran ? ffmpegTooOld(await out) : null, kept: ran };
      } catch {
        // Gone since `which` found it.
        return { value: null, kept: false };
      }
    },
    "version",
  );
