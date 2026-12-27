import { basename } from "node:path";
import { type CaptionStyle, parseSrt } from "@mockingbird/captions";
import { CAPTIONS_Y } from "@mockingbird/timeline";
import { captionFontWarning } from "../captions/burn.ts";
import { probe } from "../inspect/probe.ts";
import { findChrome } from "../install/chrome.ts";
import { inBatches } from "./batch.ts";
import { STILL } from "./insert.ts";
import { LUFS } from "./loudness.ts";
import type { Clip } from "./types.ts";

/** A crop that loses less of a clip than this isn't worth a word: 854x480 is a hair off 16:9. */
const CROPPED = 0.01;

/** How near the captions' middle a text's has to be to lie on them, both one line high. */
const ON_THEM = 0.05;

/** `names` in a few words: "every clip" for `all` of several, and the first three of a long list. */
const list = (names: string[], all: number) =>
  names.length > 1 && names.length === all
    ? "every clip"
    : names.length > 4
      ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
      : names.join(", ");

type Edit = {
  /** Whether a project's sound was brought to LUFS, its `loudness` not set. */
  levelled?: boolean;
  /** The finished picture, `WxH`; none for a split or the source's own, which crop to no clip's focus. */
  size?: string;
  /** Each with the name the caller knows it by, and its own source. */
  clips: (Pick<Clip, "focus" | "moves" | "fit"> & { name: string; path: string })[];
  inserts: { path: string }[];
  /** The captions drawn, as SRT, how, and what was asked of their style and height. */
  captions?: string;
  style: CaptionStyle;
  asked: { style?: unknown; y?: number };
  /** Whether making the captions took punctuation off a word. */
  trimmed?: boolean;
  texts: { name: string; from: number; to: number; y?: number }[];
  /** What the caller calls the captions' style and height. */
  fields: { style: string; y: string };
};

/**
 * What render chose for this edit that nobody told it to, and what it cropped, took off or
 * converted, as the last line of its result (#977): each with the field that changes it, if one
 * does. Nothing that was set is said back, and "" if there's nothing to say. A frame rate nobody
 * set is in the result already. It never fails a render that's done.
 */
export async function defaultsNote(edit: Edit): Promise<string> {
  const said = [
    ...captionsSaid(edit),
    ...(await picturesSaid(edit).catch(() => [])),
    ...(edit.levelled ? [`sound aimed at ${LUFS} LUFS (\`loudness\`)`] : []),
  ];
  return said.length ? `\nDefaults used: ${said.join("; ")}.` : "";
}

/** The captions and texts, if Chrome draws them: the result says it when it can't. */
function captionsSaid({ captions, style, asked, trimmed, texts, fields }: Edit): string[] {
  const srt = captions?.trim();
  if (!srt || !findChrome()) return [];
  const cues = parseSrt(srt);
  const o = (typeof asked.style === "string" ? { preset: asked.style } : (asked.style ?? {})) as {
    [field: string]: unknown;
  };
  const unset = (...names: string[]) =>
    ["preset", "look", ...names].every((name) => o[name] === undefined);
  const look = [
    // A font that isn't downloaded has a warning of its own.
    unset("font") && !captionFontWarning(srt, style) ? `in ${style.font}` : "",
    // `classic`'s, and only if a word is lit.
    unset("active", "pill") && cues.some((c) => /\*[^*]+\*/.test(c.text))
      ? "with the spoken word yellow"
      : "",
  ].filter(Boolean);
  const y = asked.y ?? CAPTIONS_Y;
  const on = texts.filter(
    (t) =>
      t.y === undefined &&
      Math.abs(y - CAPTIONS_Y) < ON_THEM &&
      cues.some((c) => c.start < t.to && c.end > t.from),
  );
  const drawn = [
    look.length ? `${look.join(" ")} (\`${fields.style}\`)` : "",
    asked.y === undefined ? `at ${CAPTIONS_Y} of the height (\`${fields.y}\`)` : "",
  ].filter(Boolean);
  return [
    drawn.length ? `captions ${drawn.join(", ")}` : "",
    trimmed
      ? "commas and full stops taken off the ends of caption words (SRT in render's `captions` keeps them)"
      : "",
    on.length
      ? `${list(
          on.map((t) => t.name),
          0,
        )} drawn over the captions, at ${CAPTIONS_Y} too (its \`y\`)`
      : "",
  ].filter(Boolean);
}

/** What was cropped to its middle with no focus, and what was HDR. */
async function picturesSaid({ size, clips, inserts }: Edit): Promise<string[]> {
  // render doesn't convert a still ffmpeg repeats as it is.
  const laid = inserts.map((i) => i.path).filter((p) => !STILL.test(p));
  const files = [...new Set([...clips.map((c) => c.path), ...laid])];
  const read = new Map<string, Awaited<ReturnType<typeof probe>>>();
  await inBatches(files, 8, async (f) => {
    read.set(f, await probe(f, { grid: false }));
  });
  const shape = (s = "") => {
    const [w = 0, h = 0] = s.split("x").map(Number);
    return w / h;
  };
  const lost = clips.map((c) => {
    if (!size || c.fit || c.focus || c.moves?.some((m) => m.focus)) return 0;
    const [a, b] = [shape(read.get(c.path)?.size), shape(size)];
    return 1 - Math.min(a, b) / Math.max(a, b);
  });
  const cropped = clips.filter((_, i) => (lost[i] as number) > CROPPED).map((c) => c.name);
  const most = Math.round(Math.max(0, ...lost) * 100);
  const hdr = files.filter((f) => read.get(f)?.transfer).map((f) => basename(f));
  return [
    cropped.length
      ? `${list(cropped, clips.length)} cropped to the middle to fill ${size}, losing ${cropped.length > 1 ? "up to " : ""}${most}% of the picture (\`focus\`, or \`fit\`)`
      : "",
    hdr.length ? `HDR made SDR in ${list(hdr, 0)}` : "",
  ].filter(Boolean);
}
