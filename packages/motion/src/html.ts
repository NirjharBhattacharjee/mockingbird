import { alsoMoving, watched } from "@mockingbird/audio/children";
import type { Subprocess } from "bun";
import { type Chrome, type Launch, launchChrome } from "./chrome.ts";
import { type PageFont, type PageScene, pageClock } from "./clock.ts";
import { wantsWebGpu } from "./gpu.ts";
import type { Cue } from "./index.ts";
import { jpegs } from "./jpegs.ts";
import { type CutText, offFrameWarning } from "./off-frame.ts";
import { removeFile } from "./remove.ts";
import { capture, cleanUp, onClock, openTab, type Tab } from "./tab.ts";
import { tabsFor } from "./tabs.ts";

const STILL =
  "the page never moved: every frame is the same, and its script never set mockingbird.draw. If it's meant to move, set draw as the page loads, or before mockingbird.ready is done.";

/**
 * A few threads for each ffmpeg. Left alone it starts one per core and more, each holding pictures of
 * its own: 0.9 GB more for 4K over a video on 8 cores, and no faster, as Chrome draws slower than that (#1357).
 */
const threads = (n: number) => ["-threads", `${n}`];

/**
 * How many frames a tab draws between clean-ups. Left alone, Chrome keeps what each frame is done with,
 * the video's picture most of all, for minutes: over a video at 1080p each of eight tabs went from
 * 110 MB to 290 in a minute's draw, and on (#1357). One takes a few milliseconds.
 */
const CLEAN = 30;

type RenderOptions = {
  chrome: string;
  out: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  /**
   * Seconds in at which capture starts (#649). Every tab still steps through
   * each frame before it, unseen, as the page's state may depend on all of
   * them, so a frame looks as it does from 0; only capturing is skipped.
   */
  start?: number;
  /** What the page's `Math.random` starts from (default 1), unless it sets `mockingbird.seed` (#971). */
  seed?: number;
  /** With `alpha`, it's only for a page that draws it, and the first frame captured gets its `videoFrom`. */
  video?: string;
  /** With `alpha`: seconds into `video` of the first frame the page is given (#978). */
  videoFrom?: number;
  /** Whether `video` has sound to keep. */
  audio?: boolean;
  cues?: Cue[];
  /** Fonts the page can use by name, besides the system's. */
  fonts?: PageFont[];
  /** Tabs capturing at once; without it, as many as fit in `memory`. */
  tabs?: number;
  /** The bytes the whole draw is planned to stay under: Chrome and ffmpeg together (#1357). */
  memory?: number;
  /** `drawVideo` is whether the page itself asked for the video, not the kit in case there is one. */
  onLoad?: (page: { audio: unknown; drawVideo: boolean }) => void;
  /**
   * Each warning the page left, after the last frame: a font it asked for and didn't have (#276), an
   * error in its console or its shaders, text the frame cuts (#1124), or that it never moved (#985).
   */
  onWarning?: (message: string) => void;
  /** The font families the page's text was drawn in, once the last frame is done. */
  onFonts?: (families: string[]) => void;
  /** After the last frame: the files the page read, and whether it read `mockingbird.cues` (#974). */
  onRead?: (read: { files: string[]; cues: boolean }) => void;
  /** Each frame captured, of how many: 1 to `count` (#734). */
  onFrame?: (done: number, count: number) => void;
  /** Keep the page's transparency: ProRes 4444 in a .mov, to lay over a video later (#163). */
  alpha?: boolean;
  /** Filters every frame of `video` goes through first, e.g. the engine's HDR-to-SDR conversion. */
  videoFilters?: string;
} & Omit<Launch, "gpu">;

/**
 * Renders the HTML page at `page` frame by frame in the Chrome at `chrome`
 * and encodes it to `out` as H.264. With `video`, its sound is kept and the
 * page is laid over each of its frames, or, if the page sets
 * `mockingbird.drawVideo = true`, the page gets each frame as `m.video` (an
 * ImageBitmap) and draws the whole picture itself. With `alpha` too, such a
 * page keeps its transparency, to go back over the same footage (#978).
 * Without a video, a transparent page comes out black. `onLoad` gets the page's `mockingbird.audio` once it has
 * loaded, before any frame is drawn. `onFrame` hears how many of the `count`
 * frames are captured, each time one is, in order (#734). Returns how many
 * frames were captured.
 *
 * A page's WebGL is drawn on the Mac's GPU, and the rest in software (#984).
 * One that asks for a WebGPU canvas, as it loads or in a frame, is started
 * over in a Chrome that can show it, so `onLoad` and `onFrame` start over too.
 */
export async function renderHtml(page: string, options: RenderOptions): Promise<number> {
  try {
    return await render(page, options, true);
  } catch (error) {
    if (!wantsWebGpu(error)) throw error;
    return render(page, options, "webgpu");
  }
}

async function render(
  page: string,
  {
    chrome: chromePath,
    out,
    width,
    height,
    fps,
    duration,
    start = 0,
    seed = 1,
    video,
    videoFrom = 0,
    audio = false,
    cues = [],
    fonts = [],
    tabs: asked,
    memory,
    onLoad = () => {},
    onWarning = () => {},
    onFonts = () => {},
    onRead = () => {},
    onFrame,
    alpha = false,
    videoFilters = "",
    folders,
  }: RenderOptions,
  gpu: Launch["gpu"],
): Promise<number> {
  // What the page is laid over; with alpha, that's done later.
  const base = alpha ? undefined : video;
  if (start && base) throw new Error("start is for a page on its own, not over a video");
  const load = { width, height, video: !!video, alpha, gpu: gpu === "webgpu" };
  const tabCount = asked ?? tabsFor(load, memory);
  if (!(Number.isInteger(tabCount) && tabCount >= 1)) {
    throw new Error(`tabs must be a whole number, 1 or more; got ${tabCount}`);
  }
  const total = Math.round(duration * fps);
  if (!(Number.isFinite(total) && total >= 1)) {
    throw new Error(
      `duration × fps must come to at least one frame; got ${duration} s at ${fps} fps`,
    );
  }
  // The first frame at or after `start`, as ffmpeg's trim=start keeps.
  const first = Math.ceil(start * fps - 1e-6);
  if (!(first >= 0 && first < total)) {
    throw new Error(`start must be from 0 to under ${duration} s; got ${start}`);
  }
  const count = total - first;
  const scene: PageScene = { width, height, fps, duration: total / fps, frame: 0, cues };
  // Off a Mac, Chrome starts the same way for every page, so there's nothing to start again for.
  const clock = pageClock(
    scene,
    Date.now(),
    fonts,
    gpu === "webgpu" || process.platform !== "darwin",
    seed,
  );
  let chrome: Chrome | undefined;
  let encoder: Subprocess<"pipe", "ignore", "pipe"> | undefined;
  let decoder: Subprocess<"ignore", "pipe", "pipe"> | undefined;
  let pictures: AsyncGenerator<Uint8Array> | undefined;
  let drawn = 0;
  try {
    chrome = await launchChrome(chromePath, { gpu, folders });
    const browser = chrome;
    const open = () => openTab(browser, page, scene, clock);
    // One tab first, as only a loaded page says it draws on the GPU, where each takes far more memory
    // (#1357), or that it remembers earlier frames, so one tab draws and captures them all, in order (#975).
    const one = await open();
    const fit = one.gpu && !asked ? tabsFor({ ...load, gpu: true }, memory) : tabCount;
    const others = one.everyFrame === true ? 0 : Math.min(fit, count) - 1;
    const tabs = [one, ...(await Promise.all(Array.from({ length: others }, open)))];
    // Every tab sees every frame, so one looks for text the frame cuts (#1124), unless each draws only its own.
    if (one.everyFrame !== false)
      for (const tab of tabs.slice(1)) await onClock(browser, tab, "lookAway()", 0, fps);
    onLoad({ audio: one.audio ?? undefined, drawVideo: one.drawVideo === true });
    const drawsVideo = !!video && !!one.drawVideo;
    const pre = videoFilters ? `${videoFilters},` : "";
    if (drawsVideo && video) {
      const skip = Math.round(videoFrom * fps);
      const cut = skip ? `trim=start_frame=${skip},setpts=PTS-STARTPTS,` : "";
      // Chrome reads a JPEG as full-range BT.601, whatever the video's matrix (#869). In the
      // video's own colour resolution, so a 4:4:4 screen recording keeps its fine detail.
      const jpeg = "out_color_matrix=bt601:out_range=pc,setsar=1,format=yuvj420p|yuvj422p|yuvj444p";
      decoder = Bun.spawn(
        [
          ...["ffmpeg", "-nostdin", "-loglevel", "error", ...threads(2), "-i", video, "-an"],
          ...["-vf", `${pre}fps=${fps},${cut}scale=${width}:${height}:${jpeg}`],
          ...["-f", "image2pipe", "-c:v", "mjpeg", ...threads(2), "-q:v", "2", "-"],
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      // Both wait on Chrome through their pipes, so the frames drawn count too.
      alsoMoving(watched(decoder, ["ffmpeg"]), () => drawn);
      pictures = jpegs(decoder.stdout);
    }
    // One graph for all frames, RGB or RGBA: rebuilding it on a switch gave black frames (#492).
    const png = ["-reinit_filter", "0", "-f", "image2pipe", "-framerate", `${fps}`, "-c:v", "png"];
    const inputs = [...(base ? [...threads(2), "-i", base] : []), ...threads(4), ...png, "-i", "-"];
    // The page over the video, or over black, so a half-transparent pixel blends as it shows.
    // The video's last frame stays when its sound or the page outlasts it (#886).
    const under =
      base && !drawsVideo
        ? `[0:v]${pre}fps=${fps},scale=${width}:${height},setsar=1,tpad=stop_mode=clone:stop=-1[under]`
        : `color=c=black:s=${width}x${height}:r=${fps}[under]`;
    // The page's RGB turned to YUV with BT.709's matrix, and the file tagged BT.709,
    // so players don't guess the colours (#252).
    const bt709 = "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";
    const graph = alpha
      ? `[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le,${bt709}[v]`
      : `${under};[${base ? 1 : 0}:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[page];` +
        `[under][page]overlay=format=auto:shortest=1,${bt709}[v]`;
    const codec = alpha
      ? ["prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", ...threads(6)]
      : ["libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", ...threads(4)];
    // Cut to the page's length, not to the shorter of picture and sound (#886).
    // `-aac_coder fast` at 192k avoids twoloop AAC peak overshoot on limited transients.
    const sound =
      base && audio
        ? [
            "-map",
            "0:a",
            "-c:a",
            "aac",
            "-aac_coder",
            "fast",
            "-b:a",
            "192k",
            "-t",
            `${total / fps}`,
          ]
        : [];
    encoder = Bun.spawn(
      [
        ...["ffmpeg", "-nostdin", "-loglevel", "error", "-y", ...inputs],
        ...["-filter_complex", graph, "-map", "[v]", ...sound],
        ...["-c:v", ...codec, "-movflags", "+faststart", out],
      ],
      { stdin: "pipe", stderr: "pipe" },
    );
    alsoMoving(watched(encoder, ["ffmpeg", out]), () => drawn);

    // Frame first + n is captured by tab n % tabs, a few frames ahead, and handed to ffmpeg in order.
    const queues = tabs.map(() => Promise.resolve());
    const stepped = tabs.map(() => -1);
    const pending: Promise<Buffer>[] = [];
    let next = 0;
    let opening: Buffer | undefined;
    let moved = false;
    let picture: Promise<string | undefined> = Promise.resolve(undefined);
    const schedule = () => {
      const n = next++;
      const i = first + n;
      const k = n % tabs.length;
      const tab = tabs[k] as Tab;
      // In order, one per frame; when the video runs out, the last one stays.
      const frame = picture.then(async (last) => {
        const got = await pictures?.next();
        if (got && !got.done) return Buffer.from(got.value).toString("base64");
        // The pictures ended: the video ran out, or ffmpeg failed and the render must too.
        if (decoder && (await decoder.exited) !== 0) {
          const why = (await new Response(decoder.stderr).text()).trim();
          throw new Error(`ffmpeg couldn't decode ${video}: ${why}`);
        }
        return last;
      });
      picture = frame;
      const shot = (queues[k] as Promise<void>).then(async () => {
        const jpeg = pictures ? JSON.stringify((await frame) ?? "") : '""';
        // The frames before `start`, a second per call: one call for all of them
        // could outlast Chrome's command timeout on a slow page (#649).
        const second = Math.max(1, Math.round(fps));
        for (let a = (stepped[k] as number) + 1; a < first; a += second) {
          const to = Math.min(a + second - 1, first - 1);
          const unseen = pictures ? '"blank"' : '""';
          await onClock(browser, tab, `step(${a}, ${to}, ${unseen}, false)`, to, fps);
          stepped[k] = to;
        }
        // Every frame since its last, so its page has seen each of them.
        await onClock(browser, tab, `step(${(stepped[k] as number) + 1}, ${i}, ${jpeg})`, i, fps);
        stepped[k] = i;
        return capture(browser, tab, i, fps);
      });
      // The tab's next frame waits for a clean-up, this one doesn't.
      queues[k] = shot.then(
        () => ((Math.floor(n / tabs.length) + 1) % CLEAN ? undefined : cleanUp(browser, tab)),
        () => {},
      );
      shot.catch(() => {}); // reported where it's awaited, in order
      pending.push(shot);
    };
    while (next < Math.min(count, tabs.length * 2)) schedule();
    // ffmpeg may end early, on a full disk or killed: stop drawing for it (#886).
    while (drawn < count && encoder.exitCode === null && encoder.signalCode === null) {
      const frame = await (pending.shift() as Promise<Buffer>);
      if (next < count) schedule();
      opening ??= frame;
      moved ||= !frame.equals(opening);
      try {
        encoder.stdin.write(frame);
        await encoder.stdin.flush();
      } catch {
        break; // a broken pipe: ffmpeg's own reason is below
      }
      drawn++;
      onFrame?.(drawn, count);
    }
    try {
      await encoder.stdin.end();
    } catch {} // the same broken pipe
    if ((await encoder.exited) !== 0 || drawn < count) {
      const why = (await new Response(encoder.stderr).text()).trim();
      throw new Error(
        `ffmpeg couldn't encode ${out}: ${why || `it stopped after ${drawn} of ${count} frames`}`,
      );
    }
    // A page that failed after its last frame was captured fails the render too.
    // The fonts each tab's text was drawn in, and each one it lacked, once (#276).
    const used = new Set<string>();
    const warned = new Set<string>();
    const cut: CutText[] = [];
    let readCues = false;
    for (const tab of tabs) {
      const said = (await onClock(browser, tab, "done()", total - 1, fps)) as {
        fonts?: unknown[];
        warnings?: unknown[];
        cut?: CutText[];
        undrawn?: boolean;
        readCues?: boolean;
      } | null;
      readCues ||= !!said?.readCues;
      for (const f of said?.fonts ?? []) used.add(String(f));
      for (const w of said?.warnings ?? []) warned.add(String(w));
      cut.push(...(said?.cut ?? []));
      if (said?.undrawn && !moved && count > 1 && !start) warned.add(STILL);
    }
    for (const p of browser.problems.slice(0, 3)) warned.add(`the page's console says: ${p}`);
    const more = browser.problems.length - 3;
    if (more > 0) warned.add(`Its console has ${more} more like these.`);
    const off = offFrameWarning(cut);
    if (off) warned.add(off);
    onFonts([...used].sort());
    onRead({ files: [...browser.read].sort(), cues: readCues });
    for (const w of warned) onWarning(w);
    return drawn;
  } catch (error) {
    // ffmpeg acts on SIGTERM only between writes, so a blocked one needs SIGKILL.
    encoder?.kill("SIGKILL");
    await encoder?.exited.catch(() => {});
    await removeFile(out); // Windows may hold it (#515)
    throw chrome ? chrome.explain(error) : error;
  } finally {
    // A decoder cut short is blocked writing frames nobody reads.
    decoder?.kill("SIGKILL");
    await pictures?.return(undefined);
    await chrome?.close();
  }
}
