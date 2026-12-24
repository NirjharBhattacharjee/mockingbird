import { statSync } from "node:fs";

/**
 * The encoders and filters the engine uses that a system ffmpeg can be
 * built without (#154: mockingbird uses the system's ffmpeg). libx264 is
 * the usual one: Fedora's ffmpeg-free leaves it out.
 */
export const FFMPEG_NEEDS = {
  encoders: ["libx264", "aac"],
  filters: [
    "sidechaincompress",
    "ebur128",
    "alimiter",
    "aevalsrc",
    "amix",
    "adelay",
    "overlay",
    "scale",
    "scdet",
  ],
};

/** What an ffmpeg lacks of FFMPEG_NEEDS, from its `-encoders` and `-filters` listings. */
function lacking(encoders: string, filters: string): string[] {
  // Each line is flags, a name, then a description: match the name as a word.
  const has = (text: string, name: string) => new RegExp(`^\\s*\\S+\\s+${name}\\s`, "m").test(text);
  return [
    ...FFMPEG_NEEDS.encoders.filter((n) => !has(encoders, n)),
    ...FFMPEG_NEEDS.filters.filter((n) => !has(filters, n)),
  ];
}

/** What this ffmpeg lacks of FFMPEG_NEEDS, from its `-encoders` and `-filters` lists. */
export function ffmpegMissing(
  list = (what: "-encoders" | "-filters") => {
    // Bounded, so an ffmpeg that hangs can't hang status; a failed probe lists nothing.
    const probe = Bun.spawnSync(["ffmpeg", "-hide_banner", what], {
      stderr: "ignore",
      timeout: 10_000,
    });
    return probe.exitCode === 0 ? probe.stdout.toString() : "";
  },
): string[] {
  return lacking(list("-encoders"), list("-filters"));
}

/**
 * ffmpegMissing without blocking the event loop (the MCP server answers other
 * calls meanwhile), with both listings read at once. The answer is kept for
 * this process while the ffmpeg file is unchanged, so a second `status`
 * doesn't spawn it again.
 */
export function ffmpegMissingAsync(
  ffmpeg: string,
  list = async (what: "-encoders" | "-filters") => {
    try {
      const probe = Bun.spawn([ffmpeg, "-hide_banner", what], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: 10_000,
      });
      const out = new Response(probe.stdout).text();
      return (await probe.exited) === 0 ? await out : null;
    } catch {
      // The file can vanish after `which` found it: Bun.spawn throws, a failed listing.
      return null;
    }
  },
): Promise<string[]> {
  // A listing that failed (null) isn't kept: the next call tries again.
  return keptProbe(ffmpeg, async () => {
    const [encoders, filters] = await Promise.all([list("-encoders"), list("-filters")]);
    return {
      value: lacking(encoders ?? "", filters ?? ""),
      kept: encoders !== null && filters !== null,
    };
  });
}

const probes = new Map<string, unknown>();

/**
 * `probe`'s answer for the program at `path`, kept for this process while that
 * file (its path, size and modified time) is unchanged, so installing or
 * upgrading it shows up on the next call. An answer with `kept: false`, like a
 * program that won't start, is never kept: the cause may be fixed without
 * touching the file. `what` keeps two probes of one program apart.
 */
export async function keptProbe<T>(
  path: string,
  probe: () => Promise<{ value: T; kept: boolean }>,
  what = "",
): Promise<T> {
  let key: string | undefined;
  try {
    const { size, mtimeMs } = statSync(path);
    key = `${path}\0${size}\0${mtimeMs}\0${what}`;
  } catch {}
  if (key !== undefined && probes.has(key)) return probes.get(key) as T;
  const { value, kept } = await probe();
  if (key !== undefined && kept) probes.set(key, value);
  return value;
}
