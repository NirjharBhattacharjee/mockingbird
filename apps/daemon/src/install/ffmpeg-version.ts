/** The oldest ffmpeg mockingbird works with, and the one check for it (#1047). */
import { realpathSync } from "node:fs";
import { keptProbe } from "./probes.ts";

/**
 * Below 6.0 loudness can't be measured (`ebur128=framelog=quiet`), below 6.1
 * no off-grid draft proxy (`-enc_time_base demux`), on 6.1 a render with every
 * effect deadlocks, and on 7.x J/L cuts at batch seams drift 0.2 s and HEIC
 * handling fails (#1073).
 */
export const FFMPEG_MIN = "8.0";

const HOW: Partial<Record<NodeJS.Platform, string>> = {
  win32: "`winget upgrade Gyan.FFmpeg`",
  linux:
    "a newer release of your distribution (Ubuntu 26.04 LTS has 8.0), or a build from https://ffmpeg.org/download.html",
};

/** Where Homebrew links its ffmpeg, on Apple Silicon and on Intel. */
const BREWED = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];

/** Whether Homebrew put the file at `path` there: its links lead into the Cellar. */
function fromBrew(path: string): boolean {
  try {
    return realpathSync(path).includes("/Cellar/");
  } catch {
    return false;
  }
}

/** On a Mac the remedy depends on which ffmpeg was found: upgrading one behind it changes nothing. */
function onMac(ffmpeg: string, brewed: (path: string) => boolean): string {
  if (BREWED.includes(ffmpeg) && brewed(ffmpeg)) return "`brew upgrade ffmpeg`";
  const other = BREWED.find((p) => p !== ffmpeg && brewed(p));
  return other
    ? `put ${other.replace(/\/ffmpeg$/, "")} before ${ffmpeg.replace(/\/ffmpeg$/, "")} on your PATH, so Homebrew's ffmpeg is used`
    : "`brew install ffmpeg`, or a build from https://ffmpeg.org/download.html";
}

/**
 * What to say when `ffmpeg -version` printed an older one, or null. A nightly
 * (`N-118…`, `git-…`, a dated build) and text with no version are accepted:
 * only a plain `major.minor` is compared.
 */
export function ffmpegTooOld(
  output: string,
  platform = process.platform,
  ffmpeg = BREWED[0] as string,
  brewed = fromBrew,
): string | null {
  const found = output.match(/^ffmpeg version n?(\d+)\.(\d+)(\.\d+)?/m);
  if (!found) return null;
  const [major, minor] = FFMPEG_MIN.split(".").map(Number) as [number, number];
  if (Number(found[1]) > major || (Number(found[1]) === major && Number(found[2]) >= minor))
    return null;
  const version = `${found[1]}.${found[2]}${found[3] ?? ""}`;
  return `ffmpeg ${version} is older than ${FFMPEG_MIN}, which mockingbird needs, so some renders can hang or come out wrong. For a newer one: ${platform === "darwin" ? onMac(ffmpeg, brewed) : (HOW[platform] ?? HOW.linux)}`;
}

/** ffmpegTooOld for the program at `ffmpeg`, which is run once while that file is unchanged. */
export const ffmpegTooOldAsync = async (ffmpeg: string) => {
  const out = await keptProbe(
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
        return { value: ran ? await out : "", kept: ran };
      } catch {
        // Gone since `which` found it.
        return { value: "", kept: false };
      }
    },
    "version",
  );
  // Worked out each time: Homebrew's may have been installed since.
  return ffmpegTooOld(out, process.platform, ffmpeg);
};
