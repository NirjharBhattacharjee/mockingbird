import type { AsrWord } from "@mockingbird/asr";
import { srtClock, toSrt } from "@mockingbird/captions";
import {
  CUE_BREAKS,
  clipStarts,
  type compile,
  fixed,
  SENTENCE_END,
  SPACELESS,
  type Word,
  wordsIn,
} from "@mockingbird/timeline";
import type { ModelChoice } from "../runtime.ts";
import { clipWords } from "../transcript/clips.ts";
import { sourceWords } from "../transcript/words.ts";

/** The part of a clip that captions follow: its stretch, speed, transition and where its sound comes from. */
export type CueClip = {
  from: number;
  to: number;
  speed?: number;
  transition?: { type: string; duration: number };
  sound?: { from: number; to: number };
};

/** Words as a line: a space between them, except between two in a script without spaces. */
const joined = (words: string[]) =>
  words.reduce(
    (line, w, i) =>
      line +
      (i && SPACELESS.test(w.replace(/\*/g, "")) && SPACELESS.test(words[i - 1] ?? "")
        ? ""
        : i
          ? " "
          : "") +
      w,
    "",
  );

/** A word as heard, and the words it was if the dictionary made them one (#885). */
type Timed = Pick<AsrWord, "word" | "startMs" | "endMs"> & { parts?: Timed[] };

const inSeconds = ({ word, startMs, endMs, parts }: Timed): Word => ({
  ...{ word, start: startMs / 1000, end: endMs / 1000 },
  ...(parts && { parts: parts.map(inSeconds) }),
});

/** How many words these show: a name the dictionary made one word can be two ("Gemini Pro"). */
const count = (words: { text: string }[]) =>
  words.reduce((n, w) => n + w.text.split(/\s+/).length, 0);

/**
 * Word-by-word captions as SRT, timed to the video `clips` make: `words`
 * holds each clip's words, timed in the source. A cue shows up to `perCue`
 * words; lit, each word after the first carries its start, `say
 * <00:00:01,200>this`, and render draws the one being said yellow
 * (`lit: false` shows the words without it). The page is written once, not
 * again for every word (#354). A new cue starts at a
 * clip, after a sentence, after a pause of `pauseSeconds` (default half a
 * second), once its words span `maxSeconds` (default 1.2 s, how often
 * Remotion's TikTok template turns the page), or
 * before it would show more than 20 characters a second (Netflix's limit).
 * Chinese, Japanese and Thai have no spaces: their words are joined without
 * one, and a cue holds about four characters for each of `perCue` (#276).
 */
export function wordCaptions(
  clips: CueClip[],
  words: Timed[][],
  {
    perCue = 3,
    lit = true,
    upper = false,
    maxSeconds = CUE_BREAKS.maxSeconds.fallback,
    pauseSeconds = CUE_BREAKS.pauseSeconds.fallback,
    onTrim,
  }: {
    perCue?: number;
    lit?: boolean;
    upper?: boolean;
    maxSeconds?: number;
    pauseSeconds?: number;
    /** Told when a word loses the punctuation it ends in, for render's result (#977). */
    onTrim?: () => void;
  } = {},
): string {
  type Said = { text: string; start: number; end: number; ends: boolean };
  // Each page with where its clip ends in the finished video: no caption outlasts its shot.
  const pages: { words: Said[]; cut: number }[] = [];
  const offsets = clipStarts(clips);
  clips.forEach((clip, i) => {
    // Captions follow the sound, which a J or L cut moves off the picture.
    const { from, to } = clip.sound ?? clip;
    const offset = (offsets[i] ?? 0) + (from - clip.from) / (clip.speed ?? 1);
    // A word's time in the finished video: a clip's speed shortens or stretches it.
    const at = (t: number) => (t - from) / (clip.speed ?? 1) + offset;
    const cut = offset + (to - from) / (clip.speed ?? 1);
    let page: Said[] = [];
    pages.push({ words: page, cut });
    // A word belongs to the clip its middle is in: Whisper's word times can be a little early or late.
    // Half-open, so a word right on a cut between two clips shows once.
    for (const w of wordsIn({ from, to }, (words[i] ?? []).map(inSeconds))) {
      const { start, end } = w;
      // Whisper puts a space before most words; a lit cue marks a word as `*word*`, so trim it.
      const text = w.word.trim().replace(/[,.;:]+$/, "");
      if (text !== w.word.trim()) onTrim?.();
      const said = {
        text: upper ? text.toLocaleUpperCase() : text,
        start: at(Math.max(start, from)),
        end: at(Math.min(end, to)),
        ends: SENTENCE_END.test(w.word),
      };
      const last = page.at(-1);
      const chars = page.reduce((n, w) => n + w.text.length, 0);
      const spaceless =
        page.length > 0 && page.every((w) => SPACELESS.test(w.text)) && SPACELESS.test(said.text);
      const full =
        (spaceless ? chars + said.text.length > perCue * 4 : count([...page, said]) > perCue) ||
        (page[0] && (chars + said.text.length) / Math.max(0.3, said.end - page[0].start) > 20) ||
        (last && (last.ends || said.start - last.end >= pauseSeconds)) ||
        (page[0] && said.start - page[0].start >= maxSeconds);
      if (full) {
        page = [];
        pages.push({ words: page, cut });
      }
      if (said.text) page.push(said);
    }
  });
  const cues = pages
    .filter(({ words }) => words.length)
    .map(({ words: page, cut }, p, all) => {
      const next = all[p + 1]?.words[0]?.start ?? Number.POSITIVE_INFINITY;
      const last = page.at(-1) as Said;
      // Stays up into a pause too short to break on rather than flickering off. Across a
      // transition the next page can start before this one ends: end with it.
      const until = Math.min(
        cut,
        next <= last.end
          ? last.end
          : next - last.end <= pauseSeconds
            ? next
            : Math.min(last.end + 0.2, next),
      );
      const said = page.map((w, j) => (lit && j ? `<${srtClock(w.start)}>${w.text}` : w.text));
      // One word has no time to carry: it's marked as it's said.
      const text = lit && page.length === 1 ? `*${said[0]}*` : joined(said);
      return { start: page[0]?.start ?? 0, end: until, text };
    });
  return toSrt(cues);
}

/** Word-by-word captions for `clips` of one video, from its cached words. */
export async function clipCaptions(
  path: string,
  log: (m: string) => void,
  clips: CueClip[],
  options: Parameters<typeof wordCaptions>[2],
  choice: ModelChoice = {},
): Promise<string> {
  const words = await clipWords(path, clips, log, choice);
  return wordCaptions(clips, words, options) || "No speech in those clips.";
}

/**
 * Word-by-word captions for a compiled project's cut, as SRT timed to the
 * finished video: speed, transitions and J and L cuts included. Each
 * source's words come from the word cache, with the project's fixed words put in (#408).
 */
export async function cutCaptions(
  cut: ReturnType<typeof compile>,
  log: (m: string) => void,
  options: Parameters<typeof wordCaptions>[2],
  choice: ModelChoice = {},
  /** How much of the speech is heard, as words not cached yet are transcribed. */
  progress?: Parameters<typeof sourceWords>[3],
): Promise<string> {
  const heard = await sourceWords(
    new Map(
      [...new Set(cut.clips.map((c) => c.path))].map((path) => [
        path,
        // The sound's stretch, which a J or L cut moves off the picture's.
        cut.clips.filter((c) => c.path === path).map((c) => c.sound ?? c),
      ]),
    ),
    log,
    choice,
    progress,
  );
  // Every word of the clip's source: wordCaptions keeps the ones inside each clip.
  const timed = ({ word, start, end, parts }: Word): Timed => ({
    ...{ word, startMs: start * 1000, endMs: end * 1000 },
    ...(parts && { parts: parts.map(timed) }),
  });
  const asr = (path: string) => fixed(heard.get(path)?.words ?? [], cut.words, path).map(timed);
  return wordCaptions(
    cut.clips,
    cut.clips.map((c) => asr(c.path)),
    options,
  );
}
