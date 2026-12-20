import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { mockingbirdHome } from "../runtime.ts";
import { type ModelFile, type PullDeps, pullFiles } from "./download.ts";
import { FONT_FILES, FONT_LICENCES } from "./fonts.ts";
import { takeLock, unpack } from "./unpack.ts";

/**
 * The headless Chrome that `motion` renders HTML pages in. One version,
 * checked against its sha256, so a page renders the same on every machine.
 * Chrome for Testing publishes no checksums; these are of the zips as
 * downloaded on 2026-11-04.
 */
export const CHROME_VERSION = "156.0.8078.80";
const CHROME_BUILDS: Record<string, { platform: string; sha256: string }> = {
  "darwin-arm64": {
    platform: "mac-arm64",
    sha256: "ea615baa2e9caf0d02d1898a6562b5f8fa9c35239707dae0f592178df5b986ac",
  },
  "darwin-x64": {
    platform: "mac-x64",
    sha256: "535d417d9034cbd11e7dacd1a71aa3d6e1b525e6d5dcd2671eb2532f01481228",
  },
  // Downloaded on 2026-11-05 (#157). Chrome for Testing has no Linux arm64 build.
  "linux-x64": {
    platform: "linux64",
    sha256: "547dcd374e02961bf998f6046a267644f8502225c36bb78ca307dab32a0b3eb4",
  },
  "win32-x64": {
    platform: "win64",
    sha256: "10a77466005e7f64e00f1a75fd1ea81f4a38a60093c65fea6895843b26e60a9a",
  },
};

/**
 * The pinned Chrome for this computer: its zip, the folder it unpacks to in
 * `~/.mockingbird/bin`, and the program in it. None for a platform that has
 * no pin yet.
 */
export function pinnedChrome(
  home = mockingbirdHome(),
  system = `${process.platform}-${process.arch}`,
) {
  const build = CHROME_BUILDS[system];
  if (!build) return undefined;
  const name = `chrome-headless-shell-${build.platform}`;
  const dir = join(home, "bin", `chrome-headless-shell-${CHROME_VERSION}`);
  const zip: ModelFile = {
    name: "Chrome",
    file: `${name}-${CHROME_VERSION}.zip`,
    url: `https://storage.googleapis.com/chrome-for-testing-public/${CHROME_VERSION}/${build.platform}/${name}.zip`,
    sha256: build.sha256,
  };
  const exe = system.startsWith("win32") ? ".exe" : "";
  return { zip, dir, program: join(dir, name, `chrome-headless-shell${exe}`) };
}

/** Whether `path` is a file this process may run. */
function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The Chrome to render in: MOCKINGBIRD_CHROME, or the pinned one once it's pulled. */
export function findChrome(env = process.env, home = mockingbirdHome(env)): string | undefined {
  if (env.MOCKINGBIRD_CHROME)
    return runnable(env.MOCKINGBIRD_CHROME) ? env.MOCKINGBIRD_CHROME : undefined;
  const program = pinnedChrome(home)?.program;
  return program && existsSync(program) ? program : undefined;
}

/**
 * `mockingbird models pull chrome`: downloads the pinned Chrome, unpacks it
 * into `~/.mockingbird/bin`, and removes any other version found there.
 */
export async function pullChrome(deps: PullDeps = {}): Promise<number> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const home = deps.home ?? mockingbirdHome();
  const pin = pinnedChrome(home);
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  // One pull at a time: two would share the download and the unpacking folder.
  const lock = join(bin, ".chrome-pull.lock");
  const holder = takeLock(lock);
  if (holder) {
    log(`Another \`mockingbird models pull chrome\` (pid ${holder}) is running; wait for it.`);
    return 1;
  }
  try {
    if (pin) await installChrome(pin, bin, deps);
    // The fonts even with no pin, for a MOCKINGBIRD_CHROME to use.
    await pullFiles(deps.fonts ?? FONT_FILES, join(home, "fonts"), deps);
    // Their licences beside them; not when a test passes its own fonts. A
    // licence that won't download is said, not a failed pull: the fonts work.
    await pullFiles(
      deps.licences ?? (deps.fonts ? [] : FONT_LICENCES),
      join(home, "fonts", "licences"),
      deps,
    ).catch((error) => {
      (deps.log ?? console.error)(
        `The fonts' licences didn't download (${error instanceof Error ? error.message : error}); run \`mockingbird models pull chrome\` again for them.`,
      );
    });
  } finally {
    rmSync(lock, { force: true });
  }
  if (!pin) {
    log(
      `The fonts are downloaded, but there's no pinned Chrome for ${process.platform}-${process.arch} yet: set MOCKINGBIRD_CHROME to one that runs here.`,
    );
    return 1;
  }
  log(`Chrome ${CHROME_VERSION} and its fonts are downloaded.`);
  return 0;
}

async function installChrome(
  pin: NonNullable<ReturnType<typeof pinnedChrome>>,
  bin: string,
  deps: PullDeps,
) {
  if (!existsSync(pin.program)) {
    await pullFiles([pin.zip], bin, deps);
    const zip = join(bin, pin.zip.file);
    // Unpacked beside the target and renamed into place, so a half-unpacked Chrome is never found.
    const unpacking = `${pin.dir}.part`;
    rmSync(unpacking, { recursive: true, force: true });
    mkdirSync(unpacking, { recursive: true });
    unpack(zip, unpacking);
    rmSync(pin.dir, { recursive: true, force: true });
    renameSync(unpacking, pin.dir);
    rmSync(zip, { force: true });
  }
  for (const old of readdirSync(bin)) {
    if (old.startsWith("chrome-headless-shell-") && join(bin, old) !== pin.dir) {
      rmSync(join(bin, old), { recursive: true, force: true });
    }
  }
}
