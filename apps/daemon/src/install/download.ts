import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { statfs } from "node:fs/promises";
import { basename, join } from "node:path";
import { CPU_ASR_MODEL, DEFAULT_ASR_MODEL, MAC_ASR_MODEL, mockingbirdHome } from "../runtime.ts";

/** `name` is what the progress line calls it; `bytes` is its size, shown before a download. */
export type ModelFile = {
  name: string;
  file: string;
  url: string;
  sha256: string;
  bytes?: number;
  /** `sampleOf` the file, for one too big to hash just to see what it is. */
  sample?: string;
};

/**
 * What `mockingbird models pull` downloads. Each one is pinned to a fixed
 * version and checked against its sha256, so a changed, truncated or corrupt
 * file is downloaded again rather than loaded.
 */
const WHISPER_PINS: ModelFile[] = [
  {
    name: "Whisper",
    file: MAC_ASR_MODEL,
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-q5_0.bin",
    sha256: "d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1",
    bytes: 1_081_140_203,
    sample: "48a24af74d0c3eec635699eee65b317e7f1c3ada86cfa619254fe683390b1cfa",
  },
  {
    name: "Whisper",
    file: CPU_ASR_MODEL,
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin",
    sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    bytes: 190_085_487,
    sample: "2145525d5436b784cd6e1818de97178d055df3d05dabed20dae7af95a26ba720",
  },
];

export const MODEL_FILES: ModelFile[] = [
  WHISPER_PINS.find((m) => m.file === DEFAULT_ASR_MODEL) as ModelFile,
  {
    name: "VAD",
    file: "silero_vad.onnx",
    url: "https://github.com/snakers4/silero-vad/raw/v6.2.2/src/silero_vad/data/silero_vad.onnx",
    sha256: "1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3",
    bytes: 2_327_524,
  },
];

/**
 * MODNet (Apache-2.0), the portrait matting model subject masks run (#260):
 * `models pull modnet` fetches it, never a plain pull, since only a subject
 * mask needs it. The fp32 export from Xenova/modnet, at a pinned commit.
 */
export const MODNET_FILE: ModelFile = {
  name: "MODNet",
  file: "modnet.onnx",
  url: "https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model.onnx",
  sha256: "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9",
  bytes: 25_888_640,
};

/** Every file the engine picks by itself, whatever computer it's on. */
const PINNED = [...WHISPER_PINS, ...MODEL_FILES, MODNET_FILE];

/**
 * The SHA-256 of sixteen 64 KB pieces of a file, spread from its start to its
 * end: 4 ms for 1 GB. A model tuned from one of ours has its name and its
 * exact size, and other numbers all the way through.
 */
export function sampleOf(path: string): string {
  const [piece, pieces] = [Buffer.alloc(65_536), 16];
  const { size } = statSync(path);
  const hasher = new Bun.CryptoHasher("sha256");
  const fd = openSync(path, "r");
  try {
    for (let i = 0; i < pieces; i++) {
      const at = Math.floor((Math.max(0, size - piece.length) * i) / (pieces - 1));
      hasher.update(piece.subarray(0, readSync(fd, piece, 0, piece.length, at)));
    }
  } finally {
    closeSync(fd);
  }
  return hasher.digest("hex");
}

/** Whether `path` is a file the engine downloaded by itself: its name, its size and what's in it. */
export function isPinned(path: string, pinned = PINNED): boolean {
  const model = pinned.find((m) => m.file === basename(path));
  try {
    if (!model || statSync(path).size !== model.bytes) return false;
    if (model.sample) return sampleOf(path) === model.sample;
    return new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex") === model.sha256;
  } catch {
    return false; // It can't be read, so nobody knows.
  }
}

export async function sha256Of(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  for await (const chunk of createReadStream(path)) hasher.update(chunk as Buffer);
  return hasher.digest("hex");
}

export type PullFileDeps = {
  fetch?: typeof fetch;
  log?: (message: string) => void;
  /** Bytes written so far, and the size the server gave (0 if it gave none). */
  onProgress?: (done: number, total: number) => void;
  /** How a retry waits; Bun.sleep, injected in tests. */
  wait?: (ms: number) => Promise<void>;
  /** The bytes free on the disk with `dir`, undefined when it won't say; injected in tests. */
  free?: (dir: string, want: number) => Promise<number | undefined>;
};

/** Left free after a download, so it doesn't fill the disk to the last byte: a tenth of its size, 100 MB at most. */
const spare = (bytes: number) => Math.min(100e6, bytes / 10);

/** The bytes free for `want` of them. Undefined when nobody can say: then go on, and a full disk says so as it's written. */
async function freeOn(dir: string, want: number): Promise<number | undefined> {
  const s = await statfs(dir).catch(() => undefined);
  if (!s?.blocks) return; // a network disk can say 0 of 0
  const room = s.bavail * s.bsize;
  if (room >= want || process.platform !== "darwin") return room;
  const more = await macRoom(dir);
  return more === undefined ? undefined : Math.max(room, more);
}

/**
 * What a Mac has free for a file someone asked for, as Finder counts it: with what macOS clears by
 * itself once there's need for it, which `statfs` leaves out. It's 0 for any disk but the Mac's own.
 */
async function macRoom(dir: string): Promise<number | undefined> {
  const ask = `ObjC.import("Foundation");
function run([dir]) {
  const [said, key] = [Ref(), $.NSURLVolumeAvailableCapacityForImportantUsageKey];
  $.NSURL.fileURLWithPath(dir).getResourceValueForKeyError(said, key, null);
  return ObjC.unwrap(said[0]);
}`;
  try {
    const argv = ["/usr/bin/osascript", "-l", "JavaScript", "-e", ask, dir];
    const p = Bun.spawn(argv, { stdin: "ignore", stderr: "ignore", timeout: 10_000 });
    const said = (await new Response(p.stdout).text()).trim();
    return /^\d+$/.test(said) ? Number(said) : undefined;
  } catch {
    return;
  }
}

/** `bytes` in words, what's needed rounded up and what's there down, so the two never read the same. */
function amount(bytes: number, round: (n: number) => number): string {
  if (bytes >= 1e9) return `${(round(bytes / 1e8) / 10).toFixed(1)} GB`;
  return `${round(bytes / 1e6)} MB`;
}

/** A failed download that trying again won't fix: a 4xx, or the wrong bytes. */
class FinalError extends Error {}

/** A failed download worth trying again, with the wait the server asked for, if it did. */
class PassingError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: number,
  ) {
    super(message);
  }
}

/** Retry-After as seconds from now: a number of them, or a date. 0 if absent or unreadable. */
function retryAfter(header: string | null): number {
  if (!header) return 0;
  const seconds = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
  return Math.max(0, Math.ceil(seconds || 0));
}

const TRIES = 3;
/** The most seconds one file's download waits between its tries, in all. */
const MAX_WAIT = 120;

/**
 * Downloads one model into `dir`, unless a file with the right checksum is
 * already there. Returns whether it downloaded anything. A 5xx, a 429, a
 * timeout or a dropped connection is tried again (#214), continuing from what
 * arrived; a 404 or a checksum mismatch isn't. The wait is what Retry-After
 * asks for, and after a 429 at least 20 then 40 s (#1111).
 */
export async function pullFile(
  model: ModelFile,
  dir: string,
  deps: PullFileDeps = {},
): Promise<boolean> {
  const { log = () => {}, wait = Bun.sleep } = deps;
  for (let attempt = 1, waited = 0; ; attempt++) {
    try {
      return await pullOnce(model, dir, deps);
    } catch (error) {
      if (error instanceof FinalError || attempt === TRIES) throw error;
      const { status, retryAfter: asked } =
        error instanceof PassingError ? error : { status: 0, retryAfter: 0 };
      const seconds = Math.max(asked, (status === 429 ? 20 : 2) * attempt);
      const message = error instanceof Error ? error.message : String(error);
      // Trying sooner than the server asked would be refused again.
      if (waited + seconds > MAX_WAIT) {
        // A header of hundreds of digits reads as Infinity, which isn't worth saying.
        const away = Number.isFinite(seconds) ? `the next try is ${seconds} s away, and ` : "";
        throw new Error(
          `${message}; ${away}a download waits ${MAX_WAIT} s at most. Run this again later.`,
        );
      }
      waited += seconds;
      log(`${message}; trying again in ${seconds} s`);
      await wait(seconds * 1000);
    }
  }
}

async function pullOnce(
  model: ModelFile,
  dir: string,
  { fetch: get = fetch, log = () => {}, onProgress = () => {}, free = freeOn }: PullFileDeps,
): Promise<boolean> {
  const path = join(dir, model.file);
  mkdirSync(dir, { recursive: true });
  // A temporary name first, so an interrupted download isn't mistaken for a
  // model. What an interrupted one left behind is kept and continued: on a slow
  // connection, starting a 1 GB file over is what makes an install take an hour.
  // Named for the checksum it's heading for, so a partial of another
  // version of the file is never continued into this one.
  const part = `${path}.${model.sha256.slice(0, 12)}.part`;
  // A partial an older pull left, named without a checksum or for another
  // version, can't be continued into this one: it's 1 GB of nothing kept.
  // Cleared even when the model is already here.
  for (const old of readdirSync(dir)) {
    const stale =
      old === `${model.file}.part` || /^[0-9a-f]{12}\.part$/.test(old.slice(model.file.length + 1));
    if (old.startsWith(`${model.file}.`) && stale && join(dir, old) !== part) {
      rmSync(join(dir, old), { force: true });
      log(`removed ${old}, a partial download of another version`);
    }
  }
  if (existsSync(path) && (await sha256Of(path)) === model.sha256) {
    log(`${model.file} is downloaded`);
    return false;
  }
  const have = existsSync(part) ? statSync(part).size : 0;
  if (have > 0 && (await sha256Of(part)) === model.sha256) {
    renameSync(part, path);
    return true;
  }
  log(
    `downloading ${model.file}${have ? `, continuing from ${size(have, 0)}` : ""}\n  from ${model.url}`,
  );
  let response = await get(model.url, have ? { headers: { range: `bytes=${have}-` } } : {});
  if (response.status === 416) {
    // The part is as long as the file or longer, and wrong, or the checksum
    // above would have matched. Kept, it would fail every pull from now on.
    rmSync(part, { force: true });
    response = await get(model.url, {});
  }
  if (!response.ok || !response.body) {
    const message = `couldn't download ${model.file}: HTTP ${response.status}`;
    // A 5xx, 429 (too many requests) or 408 (timed out) can pass; another 4xx won't.
    const passing = response.status >= 500 || response.status === 429 || response.status === 408;
    if (!passing) throw new FinalError(message);
    throw new PassingError(
      message,
      response.status,
      retryAfter(response.headers.get("retry-after")),
    );
  }
  // 206 is the rest of the file; a server that ignores the range sends all of it.
  const from = response.status === 206 ? have : 0;
  const total = from + (Number(response.headers.get("content-length")) || 0);
  // Said before a gigabyte is written, not by the disk filling part way (#1359).
  const rest = (total > from ? total : (model.bytes ?? from)) - from;
  // A partial that's started over gives its own room back.
  const back = !from && existsSync(part) ? have : 0;
  const need = rest + spare(rest) - back;
  const room = rest > 0 ? await free(dir, need) : undefined;
  if (room !== undefined && room < need) {
    await response.body.cancel().catch(() => {});
    throw new FinalError(
      `There isn't room on the disk for ${model.file}: it needs ${amount(need, Math.ceil)} free, and there's ${amount(room, Math.floor)}. Free some space, then run this again.`,
    );
  }
  let done = from;
  try {
    const fd = openSync(part, from ? "a" : "w");
    try {
      for await (const chunk of response.body) {
        writeFileSync(fd, chunk); // all of it: writeSync can write less on a disk nearly full
        done += chunk.byteLength;
        onProgress(done, total === from ? 0 : total);
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOSPC" && code !== "EDQUOT") throw error;
    // Trying again can't help. What arrived is kept, and continued next time.
    throw new FinalError(
      `The disk filled up while downloading ${model.file}. Free some space, then run this again.`,
    );
  }
  if ((await sha256Of(part)) !== model.sha256) {
    rmSync(part, { force: true });
    throw new FinalError(
      `${model.file} didn't match its expected checksum. Run this again; if it keeps happening, please open an issue.`,
    );
  }
  renameSync(part, path);
  return true;
}

export type PullDeps = PullFileDeps & {
  home?: string;
  /** Injected in tests; the pinned list otherwise. */
  files?: ModelFile[];
  /** The fonts `models pull chrome` downloads; injected in tests. */
  fonts?: ModelFile[];
  /** Their licence files; injected in tests. */
  licences?: ModelFile[];
  modelsDir?: string;
  /** Gets the line from progressLine, at most every quarter second. */
  progress?: (line: string) => void;
};

type Download = { name: string; done: number; total: number };

const bar = (fraction: number) => {
  const full = Math.round(Math.min(1, fraction) * 8);
  return "█".repeat(full) + "░".repeat(8 - full);
};

const size = (done: number, total: number) => {
  if (!total) return `${Math.round(done / 1e6)} MB`;
  return total >= 1e8
    ? `${(done / 1e9).toFixed(1)}/${(total / 1e9).toFixed(1)} GB`
    : `${Math.round(done / 1e6)}/${Math.round(total / 1e6)} MB`;
};

/**
 * One line for the downloads still running, short enough for an 80-column
 * terminal: `Whisper ███░░░░░ 0.4/1.1 GB`.
 * Empty once they've all finished.
 */
export function progressLine(downloads: Download[]): string {
  return downloads
    .filter((d) => !d.total || d.done < d.total)
    .map((d) => `${d.name} ${d.total ? `${bar(d.done / d.total)} ` : ""}${size(d.done, d.total)}`)
    .join("   ");
}

/**
 * The only network calls mockingbird makes (ARCHITECTURE.md §9) are this,
 * the Whisper and VAD models, and pullChrome (Chrome and its fonts). Each runs when the user asks
 * for it and says where each download comes from.
 */
export async function pullModels(deps: PullDeps = {}): Promise<number> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const home = deps.home ?? mockingbirdHome();
  await pullFiles(deps.files ?? MODEL_FILES, deps.modelsDir ?? join(home, "models"), deps);
  log("All models are downloaded.");
  return 0;
}

export async function pullFiles(files: ModelFile[], dir: string, deps: PullDeps) {
  const log = deps.log ?? ((m: string) => console.error(m));
  let shown = 0;
  for (const model of files) {
    const progress = (done: number, total: number) => {
      if (Date.now() - shown < 250) return;
      shown = Date.now();
      deps.progress?.(progressLine([{ name: model.name, done, total }]));
    };
    try {
      await pullFile(model, dir, {
        fetch: deps.fetch,
        log,
        onProgress: progress,
        wait: deps.wait,
        free: deps.free,
      });
    } finally {
      // A pull that has ended leaves the line straight away, so the last
      // thing shown is never a stale byte count.
      deps.progress?.("");
    }
  }
}
