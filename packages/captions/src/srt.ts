/** One caption: its text, and when it shows, in seconds. */
export type Cue = { start: number; end: number; text: string };

/** An SRT time: `00:01:02,345`. */
export const srtClock = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  const hh = String(Math.floor(ms / 3_600_000)).padStart(2, "0");
  const mm = String(Math.floor(ms / 60_000) % 60).padStart(2, "0");
  const ss = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss},${String(ms % 1000).padStart(3, "0")}`;
};

/** `cues` as SRT text. */
export const toSrt = (cues: Cue[]) =>
  cues
    .map((c, i) => `${i + 1}\n${srtClock(c.start)} --> ${srtClock(c.end)}\n${c.text}`)
    .join("\n\n");

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;

/** `01:02:03,450` or `02:03.45` in seconds; undefined if it isn't a time. */
function srtTime(text: string): number | undefined {
  const m = TIME.exec(text);
  if (!m) return undefined;
  const [, h = "0", min = "0", s = "0", ms = "0"] = m;
  return Number(h) * 3600 + Number(min) * 60 + Number(s) + Number(ms.padEnd(3, "0")) / 1000;
}

/** A word's start inside a cue's text, as in WebVTT karaoke: `<00:00:01,200>`. */
const WORD_TIME = /<(?:\d+:)?\d{1,2}:\d{1,2}[,.]\d{1,3}>/g;

/**
 * A cue whose text times its words, `say <00:00:01,200>this`, as one cue a
 * word with the word being said written *like this* (#354): the first word
 * from the cue's start, each other from its time, the last until the cue's
 * end. A time outside the cue, or before the one before it, is clamped
 * into the cue and in order. A word already marked keeps its own marks.
 */
function lit(start: number, end: number, text: string): Cue[] {
  // Each time stays inside the cue and never goes back, so the word cues never overlap.
  const times = [start];
  for (const m of text.matchAll(WORD_TIME)) {
    times.push(Math.min(end, Math.max(times.at(-1) ?? start, srtTime(m[0]) ?? 0)));
  }
  const words = text.split(WORD_TIME);
  return words.map((_, j) => ({
    start: times[j] ?? start,
    end: times[j + 1] ?? end,
    text: words
      .map((w, k) =>
        k === j && w.trim() && !w.includes("*") ? w.replace(/^(\s*)(.*?)(\s*)$/s, "$1*$2*$3") : w,
      )
      .join(""),
  }));
}

/**
 * The cues in SRT text. A cue without a time line, without text, or that
 * ends before it starts is left out. A cue that times its words becomes one
 * cue a word, each lighting its word (see lit). Other tags like `<i>` are
 * dropped, since the captions are drawn in one style.
 */
export function parseSrt(srt: string): Cue[] {
  return srt
    .replace(/\r/g, "")
    .split(/\n[ \t]*\n/)
    .flatMap((block) => {
      const lines = block.trim().split("\n");
      const at = lines.findIndex((line) => line.includes("-->"));
      const [from = "", to = ""] = (lines[at] ?? "").split("-->");
      const start = srtTime(from);
      const end = srtTime(to);
      if (at < 0 || start === undefined || end === undefined) return [];
      const text = lines.slice(at + 1).join("\n");
      return (text.search(WORD_TIME) >= 0 ? lit(start, end, text) : [{ start, end, text }])
        .map((c) => ({ ...c, text: c.text.replace(/<[^>]*>/g, "").trim() }))
        .filter((c) => c.end > c.start && c.text);
    });
}
