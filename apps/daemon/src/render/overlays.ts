import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Cue } from "@mockingbird/captions";
import { load } from "@mockingbird/timeline";
import { libraryFolders } from "@mockingbird/versions";
import { PLUGIN } from "../guide.ts";
import { hit } from "../install/cache.ts";
import { fontFaces } from "../install/fonts.ts";
import { withKit } from "../motion/kit.ts";
import { needChrome, sandboxed, within } from "../motion/run.ts";
import { mockingbirdHome, requireFile } from "../runtime.ts";
import type { Under } from "./beneath.ts";
import { onFrames } from "./camera.ts";
import type { Sound } from "./mix.ts";
import { cuesIn, type Reads, readKey, readsIn, readsWith } from "./page-reads.ts";
import type { Fraction } from "./progress.ts";
import { fontStamps, stamp, stampFolder } from "./stamp.ts";
import type { Insert } from "./types.ts";

/** What `render` names its outputs, after the project: `<project>-render-N.mp4`. */
const OUTPUT = /-(?:render|draft|sound)-\d+\.(?:mp4|m4a|srt)$/i;

/** A project file, by what's in it: a page's own data is JSON too. One that doesn't read counts. */
const isProject = (path: string) => {
  if (!path.endsWith(".json")) return false;
  try {
    return !load(path).created;
  } catch {
    return false;
  }
};

/** `%xx` runs read as the UTF-8 they spell; one that isn't is left as it is. */
const unUrl = (s: string) =>
  s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

const char = (code: number, or: string) => (code <= 0x10ffff ? String.fromCodePoint(code) : or);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const unHtml = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, named) =>
    named ? (ENTITIES[named.toLowerCase()] as string) : char(Number(hex ? `0x${hex}` : dec), all),
  );

/** A script's and a style sheet's backslash escapes: `\u0020`, `\x20`, `\20 `, `\'`. */
const unSlash = (s: string) =>
  s.replace(
    /\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2})|([0-9a-f]{1,6}) ?|([\s\S]))/gi,
    (all, u, u4, x, css, other) => other ?? char(Number(`0x${u ?? u4 ?? x ?? css}`), all),
  );

const bare = (s: string) => s.replace(/[^a-z0-9]/g, "");

/** Whether `text` names a file, however it's escaped there. When unsure, it does. */
function naming(text: string) {
  const html = unHtml(text);
  const all = [text, html, unSlash(html)]
    .flatMap((t) => [t, unUrl(t)])
    .join("\n")
    .normalize("NFC")
    .toLowerCase();
  // An entity not read here (`&eacute;`) could be any character: then letters and digits decide.
  const other = /&(?!(?:amp|lt|gt|quot|apos);)[a-z][a-z0-9]*;/.test(all);
  const loose = other ? bare(all.replace(/&[a-z][a-z0-9]*;/g, "")) : undefined;
  return (name: string) => {
    const n = name.normalize("NFC").toLowerCase();
    return all.includes(n) || !!loose?.includes(bare(n));
  };
}

/**
 * Whether a file beside a page is part of what it looks like. Every project there, and every
 * output named after one, changes with each edit and render, so it isn't (#897), unless the
 * page, or a script or style sheet in its folder, names it. `files` are all of that folder's.
 */
const drawnFrom = (html: string) => (files: string[]) => {
  let named: ((name: string) => boolean)[] | undefined;
  return (name: string, path: string) => {
    if (!isProject(join(dirname(path), name.replace(OUTPUT, ".json")))) return true;
    // Read once, and only if there's a project or render to leave out.
    named ??= [
      html,
      ...files.filter((f) => /\.(?:m?js|css)$/i.test(f)).map((f) => readFileSync(f, "utf8")),
    ].map(naming);
    return named.some((names) => names(name));
  };
};

/**
 * A project's overlays (#163), inserts whose picture is an HTML page: each
 * rendered alone with its transparency (ProRes 4444) at the project's size
 * and rate for its stretch, kept under ~/.mockingbird/cache/overlays/ by the
 * page's folder and the look, and laid over the cut like b-roll. A page's
 * `mockingbird.audio` joins the project's sound, timed from the overlay. `warnings`
 * are what went wrong in a page that was drawn all the same, kept with it (#985).
 * A page that sets `mockingbird.drawVideo` gets the picture under its stretch as `m.video` (#978).
 */
export async function overlays(
  inserts: Insert[],
  look: { size: string; fps: number },
  log: (m: string) => void,
  /** How far through the inserts it is, told as each one starts and as each frame of a page is captured (#734). */
  progress?: Fraction,
  /** Draws a page in Chrome; a test passes its own to see what was asked (#649). */
  draw: typeof sandboxed = sandboxed,
  /** The finished video's captions; each page gets those on screen while it is (#974). */
  captions: Cue[] = [],
  /** The picture under an insert, with those `laid` before it; undefined if there's none. */
  beneath?: (insert: Insert, laid: Insert[]) => Promise<Under | undefined>,
): Promise<{ inserts: Insert[]; sounds: (Sound & { path: string })[]; warnings: string[] }> {
  const laid: Insert[] = [];
  const heard: (Sound & { path: string })[] = [];
  const warnings: string[] = [];
  for (const [i, insert] of inserts.entries()) {
    progress?.(i / inserts.length);
    if (!/\.html?$/i.test(insert.path)) {
      laid.push(insert);
      continue;
    }
    const page = requireFile(insert.path, "Page");
    const [width = 0, height = 0] = look.size.split("x").map(Number);
    // Stepped from its start, with what a trim hid (#645), but captured only from there (#649).
    const hidden = insert.trimmed ?? 0;
    const span = Math.round((insert.to - insert.from + hidden) * 1000) / 1000;
    // The first frame time the trim didn't hide; with none before the insert ends, nothing to lay.
    const first = Math.ceil(hidden * look.fps - 1e-6);
    if (first >= Math.ceil((insert.to - insert.from + hidden) * look.fps - 1e-6)) {
      log(`${basename(page)}: no frame time on screen, left out`);
      continue;
    }
    // As many frames as the render shows it for (#835). The page is drawn for
    // round(duration × fps), which can fall a frame short of that.
    const on = onFrames({ start: insert.from, end: insert.to }, look.fps);
    const total = first + Math.max(1, Math.round((on.end - on.start) * look.fps));
    const duration = Math.round(span * look.fps) === total ? span : total / look.fps;
    // A page loads its neighbours (CSS, images, the kit), so their sizes and times are in the key.
    // The pinned fonts are in it too, since the page draws with them. 3: pages
    // drawn before the font check (#276) are drawn again, through it.
    const fonts = fontFaces();
    const hash = createHash("sha256").update(
      JSON.stringify([
        // Up one when pages are drawn differently: 4 is what #985 waits for and warns about,
        // 5 Linux's letters where the page put them (#1305), 6 the cues and library files of #974,
        // 7 the video under a page (#978).
        7,
        basename(page),
        look,
        duration,
        fontStamps(fonts),
        ...(hidden ? [hidden] : []),
      ]),
    );
    const html = readFileSync(page, "utf8");
    stampFolder(hash, dirname(page), undefined, drawnFrom(html));
    // The kit and the styles live in the plugin, not beside the page: a rebuilt
    // kit.js or styles.js has to change the key of every page that imports it.
    const motionDir = join(PLUGIN, "skills", "motion-graphics");
    hash.update(
      JSON.stringify(
        [
          ['from "KIT"', "kit.js"],
          ['from "STYLES"', "styles.js"],
        ]
          .filter(([use]) => html.includes(use as string))
          .map(([, file]) => stamp(join(motionDir, file as string))),
      ),
    );
    const base = hash.digest("hex").slice(0, 32);
    const cache = join(mockingbirdHome(), "cache", "overlays");
    const cues = cuesIn(captions, insert.from, insert.to, hidden);
    // The project's footage and assets, which `motion` lets a page read too (#370).
    const folders = libraryFolders(dirname(page));
    const readList = join(cache, `${base}.reads.json`);
    hit(readList);
    let reads: Reads = readsIn(readList);
    const under = await beneath?.(insert, laid);
    let key = readKey(base, reads, cues, under?.key);
    const at = (end: string) => join(cache, `${key}${end}`);
    if (hit(at(".mov")) && existsSync(at(".json"))) {
      log(`${basename(page)}: reusing the overlay rendered before`);
    } else {
      mkdirSync(cache, { recursive: true });
      log(`${basename(page)}: rendering ${duration.toFixed(1)} s of overlay`);
      // Temp names of its own, so two renders of one overlay don't write the same file.
      const part = join(cache, `${base}.${process.pid}-${randomUUID()}.part`);
      // A page copied from the templates imports "KIT", which motion fills in; so does this.
      const filled = withKit(page);
      const drawn = async (over: object) => {
        const said = await draw(
          {
            script: filled,
            chrome: needChrome(),
            out: `${part}.mov`,
            width,
            height,
            fps: look.fps,
            duration,
            start: hidden,
            alpha: true,
            fonts,
            cues,
            folders,
            ...over,
          },
          "the overlay page",
          // A page's own share of the inserts, from its frames.
          progress && ((done, count) => progress((i + done / count) / inserts.length)),
        );
        return JSON.parse(said.trim().split("\n").at(-1) || "{}") ?? {};
      };
      const overVideo = async (u: Under) => {
        log(`${basename(page)}: rendering the footage under it`);
        const videoFrom = await u.make(`${part}.mp4`);
        return { ...(await drawn({ video: `${part}.mp4`, videoFrom })), video: true };
      };
      try {
        // Only the page can say it draws the video, so the first time it's asked.
        let result =
          under && reads.video ? await overVideo(under) : await drawn({ askVideo: !!under });
        if (under && result.needsVideo) result = await overVideo(under);
        writeFileSync(`${part}.json`, JSON.stringify(result.sounds ?? []));
        reads = readsWith(reads, { ...result.read, video: result.video }, folders);
        key = readKey(base, reads, cues, under?.key);
        if (key !== base) {
          writeFileSync(`${part}.reads.json`, JSON.stringify(reads));
          renameSync(`${part}.reads.json`, readList);
        }
        rmSync(at(".warnings.json"), { force: true });
        if (result.warnings?.length) {
          writeFileSync(`${part}.warnings.json`, JSON.stringify(result.warnings));
          renameSync(`${part}.warnings.json`, at(".warnings.json"));
        }
        // These first: a reader goes by the .mov, and finds its lists there.
        renameSync(`${part}.json`, at(".json"));
        renameSync(`${part}.mov`, at(".mov"));
      } finally {
        rmSync(`${part}.mp4`, { force: true });
        rmSync(`${part}.mov`, { force: true });
        rmSync(`${part}.json`, { force: true });
        rmSync(`${part}.warnings.json`, { force: true });
        rmSync(`${part}.reads.json`, { force: true });
        if (filled !== page) rmSync(filled, { force: true });
      }
    }
    // Only there when there are some.
    const warned = at(".warnings.json");
    laid.push({ ...insert, path: at(".mov"), ...(hidden && { drawnFrom: hidden }) });
    const sounds = JSON.parse(readFileSync(at(".json"), "utf8")) as unknown;
    if (existsSync(warned)) {
      for (const w of JSON.parse(readFileSync(warned, "utf8")) as string[])
        warnings.push(`${basename(page)}: ${w}`);
    }
    for (const [i, t] of (Array.isArray(sounds) ? sounds : []).map((v) => v ?? {}).entries()) {
      const from = within(t.at, 0, Number.MAX_VALUE, `audio[${i}].at`, 0) - hidden;
      // The overlay is off screen by then (#948).
      if (from >= insert.to - insert.from) continue;
      heard.push({
        path: requireFile(String(t.path), `${basename(page)}'s audio[${i}]`),
        at: insert.from + Math.max(0, from),
        ...(from < 0 && { skip: -from }),
        volume: within(t.volume, 0, 4, `audio[${i}].volume`, 1),
        loop: !!t.loop,
        duck: !!t.duck,
      });
    }
  }
  progress?.(1);
  return { inserts: laid, sounds: heard, warnings: [...new Set(warnings)] };
}
