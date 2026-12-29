import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  loadAudio,
  onClock,
  type PcmAudio,
  sawTracks,
  soundInput,
  TRACK,
  tracksOf,
} from "@mockingbird/audio";
import { callSignal, spawn } from "@mockingbird/motion/children";
import type { Word } from "@mockingbird/timeline";
import { renameOver } from "@mockingbird/timeline";
import { probe } from "../inspect/probe.ts";
import { seekable, startsAgain } from "../inspect/stream.ts";
import { hold } from "../install/cache.ts";
import type { Engines } from "../install/whisper.ts";
import {
  asrChoice,
  checkChoice,
  choiceEnv,
  languageModels,
  type ModelChoice,
  mockingbirdHome,
  requireFile,
} from "../runtime.ts";
import { withTurn } from "../turn.ts";
import { align } from "./align.ts";
import { enginesFor } from "./engines.ts";
import { onlyEnglish } from "./languages.ts";
import { note } from "./notes.ts";
import { spellers, spellRun } from "./spell.ts";
import { hear, type Progress, timedWords } from "./transcribe.ts";

/** A stretch of a source, in seconds. */
export type Span = { from: number; to: number };

/** `spans` in order, joined where they overlap or are less than `gap` seconds apart. */
export function union(spans: Span[], gap = 0): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && s.from <= last.to + gap) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}

/** How many seconds `spans` cover, counting an overlap once. */
const length = (spans: Span[]) => union(spans).reduce((n, s) => n + s.to - s.from, 0);
/** How much of `spans` lies between `from` and `to`. */
const within = (spans: Span[], from: number, to: number) =>
  length(
    spans
      .map((s) => ({ from: Math.max(s.from, from), to: Math.min(s.to, to) }))
      .filter((s) => s.to > s.from),
  );

/** The parts of `needed` that `covered` leaves out. */
export function uncovered(needed: Span[], covered: Span[]): Span[] {
  const have = union(covered);
  const out: Span[] = [];
  for (const n of union(needed)) {
    let at = n.from;
    for (const c of have) {
      if (c.to <= at || c.from >= n.to) continue;
      if (c.from > at) out.push({ from: at, to: c.from });
      at = Math.max(at, c.to);
    }
    if (at < n.to) out.push({ from: at, to: n.to });
  }
  return out.filter((s) => s.to - s.from > 0.01);
}

/**
 * A source's words and silences as heard so far, and the stretches they
 * cover. `language` is the one detected for it on auto, and `model` the one
 * that heard it, kept so every later stretch is heard the same way.
 */
type Heard = {
  covered: Span[];
  words: Word[];
  gaps: Span[];
  language?: string;
  model?: string;
  tracks?: number;
};

/**
 * The silences in `source` from `from` to `to` seconds: 80 ms or more under
 * `noise` dBFS (default -35, or the project's `transcription.silence`, #351),
 * the gaps between words that a cut can land in.
 */
export async function silences(
  source: string,
  { from, to }: Span,
  noise = DEFAULT_SILENCE_DB,
): Promise<Span[]> {
  const { input, cut, after } = await soundInput(source, { from, to });
  const proc = spawn(
    [
      ...["ffmpeg", "-nostdin", "-nostats", ...input],
      ...[
        "-map",
        `0:${TRACK}`,
        "-af",
        `${cut}${onClock()},silencedetect=n=${noise}dB:d=0.08`,
        "-f",
        "null",
        "-",
      ],
      ...after,
    ],
    { stderr: "pipe" },
  );
  const said = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0) {
    throw new Error(`ffmpeg couldn't find the pauses in ${source}: ${said.trim()}`);
  }
  const ms = (t: number) => Math.round(t * 1000) / 1000;
  const out: Span[] = [];
  let start: number | undefined;
  for (const [, edge, at] of said.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = from + Number(at);
    if (edge === "start") start = Math.max(from, t);
    else if (start !== undefined) {
      out.push({ from: ms(start), to: ms(t) });
      start = undefined;
    }
  }
  // A silence still going at the end of the stretch.
  if (start !== undefined) out.push({ from: ms(start), to: ms(to) });
  return out;
}

/** The level in dBFS below which sound counts as a pause, when none is set. */
export const DEFAULT_SILENCE_DB = -35;

/**
 * Where a source's words are kept: a file per source, model and language
 * under ~/.mockingbird/cache/words/. A source that changes on disk gets a new
 * one, so its old words are never used. `again` is whether its clock starts
 * again (#1170): words heard before that was known are at the wrong times, and so are those from
 * before its copy had no gaps of its own (#1231).
 */
export function heardFile(
  source: string,
  model: string,
  language: string,
  silence?: number,
  again = false,
): string {
  const { size, mtimeMs } = statSync(source);
  const key = createHash("sha256")
    // "5": words placed by DTW, the silences between them, and both on the file's own clock (#879).
    // A silence level is in the key only when one is set, so the default's files stay.
    .update(
      JSON.stringify([
        ...[5, source, size, mtimeMs, resolve(model), language],
        ...(silence === undefined || silence === DEFAULT_SILENCE_DB ? [] : [silence]),
        ...(again ? ["one clock", 2] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 32);
  return join(mockingbirdHome(), "cache", "words", `${key}.json`);
}

/** What's kept in `file`, one of `heardFile`'s. */
function kept(file: string): Heard {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // Not heard yet, or a file from a crash: hear it again.
    return { covered: [], words: [], gaps: [] };
  }
}

/**
 * The cache file for `source` under the settings as they are now: the model
 * and language, and on auto the language map detection picks the model from.
 */
function keptIn(source: string, again: boolean, choice: ModelChoice): string {
  const { whisperModel, language } = asrChoice(() => {}, choiceEnv(choice, process.env));
  const heardIn = language === "auto" ? `auto ${JSON.stringify(languageModels())}` : language;
  return heardFile(source, whisperModel, heardIn, choice.silence, again);
}

/** The cache file each call is filling now: a second call for it waits (#235). */
const filling = new Map<string, Promise<unknown>>();

/** `fn` once no other call in this process is filling `file`. */
export async function serially<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const run = (filling.get(file) ?? Promise.resolve()).catch(() => {}).then(fn);
  filling.set(file, run);
  try {
    return await run;
  } finally {
    if (filling.get(file) === run) filling.delete(file);
  }
}

/**
 * Each source's words and silences over the stretches asked for (absolute
 * paths), heard once and kept, so a later call hears only what no call
 * before it did. A new stretch is decoded and heard with 2 s either side, as
 * captions are, and keeps the words whose middle is in it. Names are fixed
 * from the dictionary as the words are read, so a word added to the
 * dictionary later still applies. `choice` is the project's transcription;
 * with the language on auto it's detected from the first stretch heard, as
 * `transcribe` does. `progress` hears how many of the seconds asked for are
 * heard after each piece, those already kept counted as done.
 * ponytail: calls are serialised per cache file in this process only; two
 * engine processes filling one file at once keep the last one's words.
 */
export async function sourceWords(...args: Parameters<typeof wordsOf>): ReturnType<typeof wordsOf> {
  const [sources, , choice = {}] = args;
  checkChoice(choice);
  // Hearing is a heavy job, and words already kept are none. The turn (#1360) is taken here, never
  // inside `serially`: a render has its turn and then waits there, so an edit that waited for a
  // turn from in there would hold both up for good. What changes after this look is heard anyway.
  for (const [source, spans] of sources) {
    const file = keptIn(source, await startsAgain(requireFile(source, "File")), choice);
    if (uncovered(spans, kept(file).covered).length) return withTurn(() => wordsOf(...args));
  }
  return wordsOf(...args);
}

async function wordsOf(
  sources: Map<string, Span[]>,
  log: (m: string) => void,
  choice: ModelChoice = {},
  progress?: Progress,
): Promise<Map<string, { words: Word[]; gaps: Span[] }>> {
  const total = [...sources.values()].reduce((n, spans) => n + length(spans), 0);
  let done = 0;
  const report = (at: number) => progress?.(Math.min(at, total), total, "seconds of speech heard");
  const settings = (say = log) => asrChoice(say, choiceEnv(choice, process.env));
  const { language } = settings();
  const out = new Map<string, { words: Word[]; gaps: Span[] }>();
  // data.db's dictionary is read once for every source, not once each.
  const spellerFor = spellers(log);
  let engines: Engines | undefined;
  try {
    for (const [source, spans] of sources) {
      const again = await startsAgain(requireFile(source, "File"));
      const file = keptIn(source, again, choice);
      const heard = await serially(file, async () => {
        const heard = kept(file);
        // Stretches less than 4 s apart are heard as one: their padding would overlap anyway.
        // Progress counts only the seconds asked for (`need`), not the gaps
        // between them or the padding, so it measures what `total` does.
        const need = uncovered(spans, heard.covered);
        const todo = union(need, 4);
        done += length(spans) - length(need);
        report(done);
        const start = done;
        if (!todo.length) return heard;
        // On auto, each source is detected on its own, once: the language heard
        // first is kept with its words, and later stretches are held to it.
        let mine: Engines | undefined;
        const enginesHere = async (piece: PcmAudio) => {
          if (language !== "auto") {
            engines ??= (await enginesFor(piece, choice, log, process.env, { dtw: true })).engines;
            return engines;
          }
          if (!mine) {
            // The model detection chose comes back with the language: an
            // English-only global model can't hear the Italian it found (#282).
            const held = heard.language
              ? { model: choice.model ?? heard.model, language: heard.language }
              : choice;
            const picked = await enginesFor(piece, held, log, process.env, { dtw: true });
            mine = picked.engines;
            heard.model = picked.model;
            if (picked.language !== "auto") heard.language = picked.language;
          }
          return mine;
        };
        try {
          const info = await probe(source);
          // Kept with the words, so a later call says it with no ffprobe (#1100).
          heard.tracks = await tracksOf(source);
          if (info.audio) {
            const read = again ? await seekable(source) : source;
            // Hearing it can take longer than an unused copy is kept (#1233).
            using _ = hold(again ? [read] : []);
            const before = heard.covered;
            const fresh = (middle: number, s: Span) =>
              middle >= s.from &&
              middle < s.to &&
              !before.some((c) => middle >= c.from && middle < c.to);
            for (const s of todo) {
              // Silences either side too, for a cut at the stretch's edge to land in.
              const around = { from: Math.max(0, s.from - 2), to: s.to + 2 };
              heard.gaps = union([
                ...heard.gaps,
                ...(await silences(read, around, choice.silence)),
              ]);
              // Only this stretch decoded: a minute of an 8-hour source isn't 880 MiB of PCM.
              const piece = await loadAudio(read, { ...around, signal: callSignal() });
              const using = await enginesHere(piece);
              const placed: (Word & { at?: [number, number] })[] = [];
              for await (const c of hear(piece, around.from * 1000, using)) {
                for (const w of timedWords(c.heard, c.offsetMs)) {
                  const at: [number, number] | undefined =
                    w.atMs === undefined
                      ? undefined
                      : [w.atMs / 1000, (w.atEndMs ?? w.atMs) / 1000];
                  placed.push({ word: w.word, start: w.startMs / 1000, end: w.endMs / 1000, at });
                }
                report(start + within(need, 0, Math.min(s.to, c.endMs / 1000)));
              }
              // A word belongs to the stretch its middle is in: by its DTW points where it has them.
              for (const w of align(placed, heard.gaps)) {
                if (fresh((w.start + w.end) / 2, s)) heard.words.push(w);
              }
            }
          }
          // Heard, or a source with no audio to hear: either way it's done.
          done = start + length(need);
          heard.covered = union([...heard.covered, ...todo]);
          heard.words.sort((a, b) => a.start - b.start);
          // Settings changed while these were heard (`models use`): they're this
          // call's, but kept under the old model's name they'd be wrong (#282).
          if (keptIn(source, again, choice) !== file) {
            log(
              "warning: the transcription settings changed while words were heard; they aren't kept",
            );
            return heard;
          }
          mkdirSync(dirname(file), { recursive: true });
          const temp = `${file}.${process.pid}.tmp`;
          writeFileSync(temp, JSON.stringify(heard));
          renameOver(temp, file);
          return heard;
        } finally {
          await (mine as Engines | undefined)?.close();
        }
      });
      if (heard.tracks !== undefined) sawTracks(source, heard.tracks);
      // Names are fixed as English ones only when the words are English.
      const spoken = heard.language ?? language;
      const spell = spellerFor(spoken);
      const model = heard.model ?? basename(settings(() => {}).whisperModel);
      if (heard.words.length) note(source, onlyEnglish(model, spoken));
      out.set(source, {
        words: spellRun(heard.words, spell, ["start", "end", 1]),
        gaps: heard.gaps,
      });
    }
  } finally {
    await engines?.close();
  }
  return out;
}
