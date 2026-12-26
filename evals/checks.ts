/**
 * The pure half of `eval:output`: parsers for what ffmpeg and the engine
 * print, and the verdicts. Every threshold is the reviewer's
 * (plugin/agents/reviewer.md); none is new here. As there, only what's broken
 * fails, and a number that can be a choice is a `report` (#968).
 */
import { wordDiff } from "../packages/asr/src/wer.ts";
import { type Clip, clipStarts } from "../packages/timeline/src/index.ts";

export type Verdict = "pass" | "fail" | "skipped" | "report";
export type Check = { name: string; topic: "3.3" | "3.4"; verdict: Verdict; measured: string };
export type Kind = "short" | "long" | "demo";

/** A stretch of the video, in seconds. */
export type Span = { start: number; end: number };

/**
 * The black and frozen stretches in ffmpeg's `blackdetect` and
 * `freezedetect` log. A freeze still open when the log ends runs to `end`.
 */
export function parseDetect(log: string, end: number): { black: Span[]; frozen: Span[] } {
  const black: Span[] = [];
  for (const m of log.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)) {
    black.push({ start: Number(m[1]), end: Number(m[2]) });
  }
  const frozen: Span[] = [];
  let open: number | undefined;
  for (const m of log.matchAll(/freezedetect\.freeze_(start|end): ([\d.]+)/g)) {
    if (m[1] === "start") open = Number(m[2]);
    else if (open !== undefined) {
      frozen.push({ start: open, end: Number(m[2]) });
      open = undefined;
    }
  }
  if (open !== undefined && end > open) frozen.push({ start: open, end });
  return { black, frozen };
}

/** The numbers in `audioStats`' text; undefined where it printed none. */
export function parseAudioStats(text: string): {
  integrated?: number;
  truePeak?: number;
  samplePeak?: number;
  /** dB between the voice and the gaps between phrases; Infinity for "far". */
  under?: number;
  /** Why the speech lines are missing, when they are. */
  noSpeech?: string;
} {
  const num = (v?: string) => (v === undefined || v === "silent" ? undefined : Number(v));
  const loud = text.match(
    /^loudness: (-?[\d.]+|silent)(?: LUFS)? integrated.*true peak (-?[\d.]+|silent)/m,
  );
  const sample = text.match(/^sample peak: (-?[\d.]+|silent)/m);
  const between = text.match(/^between phrases: .*?, (-?[\d.]+ dB|far) under the voice/m);
  const speech = text.match(/^speech: (none|not measured.*)$/m);
  return {
    integrated: num(loud?.[1]),
    truePeak: num(loud?.[2]),
    samplePeak: num(sample?.[1]),
    under: between
      ? between[1] === "far"
        ? Infinity
        : Number.parseFloat(between[1] ?? "")
      : undefined,
    noSpeech: speech?.[1] ?? (between ? undefined : "no gaps between phrases"),
  };
}

const t = (s: number) => `${s.toFixed(2)} s`;
const spans = (list: Span[]) =>
  list
    .slice(0, 5)
    .map((s) => `${t(s.start)}-${t(s.end)}`)
    .join(", ") + (list.length > 5 ? `, and ${list.length - 5} more` : "");

/** The streams: a finished video has picture and sound. */
export function streams(kind: Kind, p: { video: boolean; audio: boolean }): Check {
  const missing = [!p.video && "no picture", !p.audio && "no sound"].filter(Boolean);
  // A demo's brief can ask for a silent film; only the brief says whether this one did.
  const silentDemo = kind === "demo" && p.video && !p.audio;
  return {
    name: "streams",
    topic: "3.3",
    verdict: silentDemo ? "report" : missing.length ? "fail" : "pass",
    measured: silentDemo
      ? "no sound (fine only if the demo's brief asks for a silent film)"
      : missing.length
        ? missing.join(", ")
        : "picture and sound",
  };
}

/** A short aims for 1080x1920 and 15 to 180 s, and a square one is a choice; the reviewer checks long-form against its source and a demo against its brief. */
export function spec(kind: Kind, p: { size: string; seconds: number }): Check[] {
  const measured = (what: string) =>
    `${what} (${kind}: checked against its ${kind === "demo" ? "brief" : "source"} by the reviewer)`;
  if (kind !== "short") {
    return [
      { name: "size", topic: "3.3", verdict: "skipped", measured: measured(p.size) },
      { name: "length", topic: "3.3", verdict: "skipped", measured: measured(t(p.seconds)) },
    ];
  }
  const long = p.seconds >= 15 && p.seconds <= 180;
  return [
    {
      name: "size",
      topic: "3.3",
      verdict: p.size === "1080x1920" ? "pass" : "report",
      measured: `${p.size} (aim 1080x1920)`,
    },
    {
      name: "length",
      topic: "3.3",
      verdict: long ? "pass" : "report",
      measured: `${t(p.seconds)} (aim 15 to 180 s)`,
    },
  ];
}

/**
 * Clipped or silent sound fails; off `target` LUFS ±1, or a true peak over -1 dBTP, is a report.
 * `target` is the project's `loudness`: with "off" its level has no aim.
 */
export function loudness(
  a: ReturnType<typeof parseAudioStats>,
  target: number | "off" = -14,
): Check {
  const { integrated: i, truePeak: tp, samplePeak: sp } = a;
  if (i === undefined || tp === undefined || sp === undefined) {
    return { name: "loudness", topic: "3.3", verdict: "fail", measured: "silent or unmeasured" };
  }
  // audioStats calls a sample peak at -0.01 dBFS or over "at full scale".
  const clipped = sp >= -0.01;
  const aimed = (target === "off" || Math.abs(i - target) <= 1) && tp <= -1;
  return {
    name: "loudness",
    topic: "3.3",
    verdict: clipped ? "fail" : aimed ? "pass" : "report",
    measured: `${i.toFixed(1)} LUFS (${target === "off" ? "no aim: the project's loudness is off" : `aim ${target} ±1`}), true peak ${tp.toFixed(1)} dBTP (aim ≤ -1), sample peak ${sp.toFixed(2)} dBFS (${clipped ? "clipped" : "not clipped"})`,
  };
}

/** Music between phrases aims for 18 dB or more under the voice; closer is a report, since a score can rise in the pauses. */
export function musicUnder(a: ReturnType<typeof parseAudioStats>): Check {
  if (a.under === undefined) {
    return {
      name: "music under voice",
      topic: "3.3",
      verdict: "skipped",
      measured: `speech: ${a.noSpeech}`,
    };
  }
  const shown = Number.isFinite(a.under) ? `${a.under.toFixed(1)} dB` : "far";
  return {
    name: "music under voice",
    topic: "3.3",
    verdict: a.under >= 18 ? "pass" : "report",
    measured: `${shown} under the voice between phrases (aim 18 or more)`,
  };
}

/** Where a project's `fadeblack`s run in the finished video. */
export function fades(clips: Pick<Clip, "from" | "to" | "speed" | "transition">[]): Span[] {
  const at = clipStarts(clips);
  return clips.flatMap(({ transition: t }, i) => {
    const start = at[i] as number;
    return t?.type === "fadeblack" ? [{ start, end: start + t.duration }] : [];
  });
}

/**
 * Black fails unless a `fadeblack` holds all of it. `fadesAt` is the project's;
 * without one there's no telling a fade from a dropped frame, so black is a
 * report. A freeze of 0.5 s or more is one too.
 */
export function frames(d: { black: Span[]; frozen: Span[] }, fadesAt?: Span[]): Check[] {
  const long = d.frozen.filter((s) => s.end - s.start >= 0.5 - 1e-6);
  const faded = (b: Span) =>
    fadesAt?.some((f) => b.start >= f.start - 1e-3 && b.end <= f.end + 1e-3);
  const lost = fadesAt ? d.black.filter((b) => !faded(b)) : [];
  const shown = lost.length ? lost : d.black;
  const why = lost.length
    ? "no fadeblack there"
    : fadesAt
      ? "in a fadeblack"
      : "give --project to tell a fadeblack from a dropped frame";
  return [
    {
      name: "black frames",
      topic: "3.3",
      verdict: lost.length ? "fail" : d.black.length ? "report" : "pass",
      measured: shown.length ? `${shown.length} at ${spans(shown)} (${why})` : "none",
    },
    {
      name: "freezes",
      topic: "3.3",
      verdict: long.length ? "report" : "pass",
      measured: `${long.length} of 0.5 s or more${long.length ? ` at ${spans(long)}` : ""}`,
    },
  ];
}

/**
 * How far a cut is from the nearest pause in its source: 0 inside one.
 * `pauses` from `findPauses` over a window around the cut.
 */
export function offPause(at: number, pauses: { start: number; end: number }[]): number {
  return Math.min(
    Infinity,
    ...pauses.map((p) => (at < p.start ? p.start - at : at > p.end ? at - p.end : 0)),
  );
}

/**
 * How far off a pause a cut may land and still count as in it. silencedetect
 * marks a pause from where the sound falls under -35 dB, so the last
 * 0.1 s of a word's tail sits just outside it; a playbook in-point 0.05 to 0.1 s
 * before a word lands there too.
 * ponytail: one number for every voice; a breathy or reverberant room may need more.
 */
export const NEAR = 0.1;

/** A clip's edge: which clip, which side, the source time, and how far off a pause (undefined: not measured). */
export type Edge = { clip: string; side: "from" | "to"; at: number; off?: number };

/** Every clip's from and to lands in a pause of its source: a cut mid-word fails. */
export function cuts(edges: Edge[]): Check {
  const measured = edges.filter((e) => e.off !== undefined);
  const bad = measured.filter((e) => (e.off as number) > NEAR + 1e-6);
  if (!measured.length) {
    return {
      name: "cuts in pauses",
      topic: "3.3",
      verdict: "skipped",
      measured: "no clip edge with sound to measure",
    };
  }
  const list = bad
    .slice(0, 5)
    .map(
      (e) =>
        `${e.clip}.${e.side} ${t(e.at)} (${(e.off as number) === Infinity ? "no pause near" : `${t(e.off as number)} off`})`,
    )
    .join(", ");
  return {
    name: "cuts in pauses",
    topic: "3.3",
    verdict: bad.length ? "fail" : "pass",
    measured: `${measured.length - bad.length} of ${measured.length} edges in a pause (within ${NEAR} s)${bad.length ? `; mid-sound: ${list}${bad.length > 5 ? `, and ${bad.length - 5} more` : ""}` : ""}`,
  };
}

/** The words of `transcribe`'s lines, without its header and timestamps. */
export const heardText = (transcript: string) =>
  [...transcript.matchAll(/^\[[\d:.]+\] (.*)$/gm)].map((m) => m[1]).join(" ");

/**
 * Word error rate of what the render says against what it should say:
 * edits and words summed over the whole text, never averaged by sentence.
 * The reviewer sets no bar for it, so it's reported, not judged.
 */
export function words(said: string, heard: string): Check {
  const d = wordDiff(said, heard);
  if (!d.words)
    return {
      name: "words",
      topic: "3.4",
      verdict: "skipped",
      measured: "the reference text has no words",
    };
  const missed = d.reference.filter((w) => !w.ok).map((w) => w.word);
  return {
    name: "words",
    topic: "3.4",
    verdict: "report",
    measured: `WER ${((100 * d.edits) / d.words).toFixed(1)}% (${d.edits} edits over ${d.words} words)${missed.length ? `; not heard: ${missed.slice(0, 8).join(" ")}${missed.length > 8 ? " …" : ""}` : ""}`,
  };
}
