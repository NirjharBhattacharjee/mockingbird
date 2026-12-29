import { type AsrEngine, AsrRequestError, type AsrWord, stripNonSpeech } from "@mockingbird/asr";
import { loadAudio, type PcmAudio, windowLevels } from "@mockingbird/audio";
import { callSignal } from "@mockingbird/motion/children";
import { SENTENCE_END } from "@mockingbird/timeline";
import type { SpeechSegment } from "@mockingbird/vad";
import { clock, fineClock } from "../clock.ts";
import { probe, sounded } from "../inspect/probe.ts";
import { oneClock } from "../inspect/stream.ts";
import type { Engines } from "../install/whisper.ts";
import {
  englishOnly,
  languageCode,
  type ModelChoice,
  requireFile,
  WHISPER_LANGUAGES,
} from "../runtime.ts";
import { enginesFor } from "./engines.ts";
import { languageNotes, onlyEnglish } from "./languages.ts";
import { note } from "./notes.ts";
import { IN_MS, speller, spellRun } from "./spell.ts";
import { dropTags, unspacedStarts } from "./tokens.ts";

/**
 * Groups VAD's speech segments into chunks of at most `maxSamples`, so a long
 * recording goes to Whisper a piece at a time: each piece keeps its place in
 * the file for timestamps, and long silences never reach Whisper at all.
 * A single segment longer than that stays whole here; `pieces` bounds it.
 */
export function chunks(segments: SpeechSegment[], maxSamples: number): SpeechSegment[] {
  const out: SpeechSegment[] = [];
  for (const s of segments) {
    const last = out.at(-1);
    if (last && s.endSample - last.startSample <= maxSamples) last.endSample = s.endSample;
    else out.push({ ...s });
  }
  return out;
}

/** How far hearing has got, `done` of `total` seconds: what an MCP call's progress takes. */
export type Progress = (done: number, total: number, message?: string) => void;

/** The most audio one Whisper request gets, in seconds (#320). */
export const MAX_PIECE_S = 300;

/**
 * `c` in pieces of at most `max` samples, so no request to Whisper runs on
 * for an hour of unbroken speech: each cut lands in the middle of the
 * quietest 100 ms of the 30 s before the limit. The pieces join with no gap
 * or overlap.
 * ponytail: speech with no pause in those 30 s is cut mid-word, and Whisper
 * may mishear that one word on each side of the cut.
 */
export function pieces(c: SpeechSegment, audio: PcmAudio, max: number): SpeechSegment[] {
  const rate = audio.sampleRate;
  const size = Math.max(1, Math.round(rate / 10));
  const look = Math.min(30 * rate, Math.floor(max / 2));
  const out: SpeechSegment[] = [];
  let at = c.startSample;
  while (c.endSample - at > max) {
    const from = at + max - look;
    const levels = windowLevels(
      { sampleRate: rate, samples: audio.samples.subarray(from, at + max) },
      100,
    );
    const quietest = levels.indexOf(Math.min(...levels));
    const cut = quietest < 0 ? at + max : from + quietest * size + Math.floor(size / 2);
    out.push({ startSample: at, endSample: cut });
    at = cut;
  }
  out.push({ startSample: at, endSample: c.endSample });
  return out;
}

/**
 * Whisper's words as lines, each with the time it starts in the file: a new
 * line at the first sentence end after 20 seconds, and always by 60, so long
 * unbroken speech still gets a timestamp every minute or less.
 */
export function timedLines(words: AsrWord[], offsetMs: number): { atMs: number; text: string }[] {
  const lines: { atMs: number; words: string[] }[] = [];
  for (const w of words) {
    const at = offsetMs + w.startMs;
    const line = lines.at(-1);
    const age = line ? at - line.atMs : Number.POSITIVE_INFINITY;
    const sentenceEnded = SENTENCE_END.test(line?.words.at(-1) ?? "");
    if (!line || age >= 60_000 || (age >= 20_000 && sentenceEnded)) {
      lines.push({ atMs: at, words: [w.word] });
    } else {
      line.words.push(w.word);
    }
  }
  return lines.map((l) => ({ atMs: l.atMs, text: stripNonSpeech(l.words.join("")) }));
}

/**
 * Whisper's tokens as whole words, each with its start and end in the file.
 * A token that doesn't start with a space carries on the word before it
 * ("dict" + "ation", or a full stop), unless it starts a word in a script
 * without spaces. A word's DTW point is its first
 * token's, and `atEndMs` its last's.
 */
export function timedWords(words: AsrWord[], offsetMs: number): AsrWord[] {
  const out: AsrWord[] = [];
  const starts = unspacedStarts(words.map((w) => w.word));
  for (const [i, w] of words.entries()) {
    const last = out.at(-1);
    const at = w.atMs === undefined ? undefined : offsetMs + w.atMs;
    if (last && !/^\s/.test(w.word) && !starts.has(i)) {
      last.word += w.word;
      last.endMs = offsetMs + w.endMs;
      // A full stop has a point of its own, after the word: the word's last is its own last letter's.
      if (at !== undefined && /[\p{L}\p{N}]/u.test(w.word)) last.atEndMs = at;
    } else {
      out.push({
        ...w,
        startMs: offsetMs + w.startMs,
        endMs: offsetMs + w.endMs,
        ...(at !== undefined && { atMs: at, atEndMs: at }),
      });
    }
  }
  dropTags(out);
  return out
    .map((w) => ({ ...w, word: stripNonSpeech(w.word) }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.word));
}

/** The most words one `words` call prints, about three minutes of talk (#353). */
export const MAX_WORDS = 400;

/**
 * The first MAX_WORDS of `words` and, when there are more, the `from` (seconds)
 * for the next call: where the last of these ends, so the next word isn't clipped.
 */
export function wordPage(words: AsrWord[]): { page: AsrWord[]; next?: number } {
  const page = words.slice(0, MAX_WORDS);
  const [last, over] = [page.at(-1), words[MAX_WORDS]];
  if (!last || !over) return { page };
  return { page, next: Math.floor(Math.min(last.endMs, over.startMs) / 10) / 100 };
}

/**
 * What a `words` call ends with when it stopped at a full page: the `from` for
 * the rest, and the `to` the call was given, so following it to the letter
 * doesn't run past the stretch that was asked for (#501).
 */
export const moreLine = (next: number, to?: number) =>
  `\n\nStopped at ${MAX_WORDS} words. Call again with \`from\`: ${next}${to === undefined ? "" : ` and \`to\`: ${to}`} for the rest.`;

/**
 * Whether the speech engine ended while it was asked something. An error of its own means it
 * answered. After any other, nothing listens on its port only if it's gone: one that's busy still
 * takes the connection, so one that says nothing in two seconds is there (#1357).
 */
async function stopped(asr: AsrEngine, error: unknown): Promise<boolean> {
  if (error instanceof AsrRequestError || callSignal()?.aborted) return false;
  return !(await Promise.race([asr.health(), Bun.sleep(2000).then(() => true)]));
}

/**
 * Whisper's words for `audio`, a piece at a time: VAD's speech, in chunks
 * of up to 30 seconds (an unbroken stretch up to MAX_PIECE_S), each with
 * where it starts and ends in the file, in ms, and the language Whisper
 * heard in it, as a code.
 */
export async function* hear(
  audio: PcmAudio,
  startMs: number,
  { detectSpeech, asr }: Pick<Engines, "detectSpeech" | "asr">,
) {
  const rate = audio.sampleRate;
  const speech = chunks(await detectSpeech(audio), 30 * rate);
  for (const c of speech.flatMap((s) => pieces(s, audio, MAX_PIECE_S * rate))) {
    const piece = { sampleRate: rate, samples: audio.samples.subarray(c.startSample, c.endSample) };
    const offsetMs = startMs + (c.startSample / rate) * 1000;
    const endMs = startMs + (c.endSample / rate) * 1000;
    let result: Awaited<ReturnType<typeof asr.transcribe>>;
    try {
      result = await asr.transcribe(piece);
    } catch (error) {
      const where = `Couldn't transcribe ${clock(offsetMs)}-${clock(endMs)}`;
      if (await stopped(asr, error)) {
        throw new Error(
          `${where}: the speech engine stopped, most likely because the computer ran short of memory. Close other apps and try again, or use a smaller speech model (\`mockingbird models\` lists them).`,
          { cause: error },
        );
      }
      const said = error instanceof Error ? error.message : String(error);
      throw new Error(`${where}: ${said}. \`mockingbird doctor\` checks whisper-server.`, {
        cause: error,
      });
    }
    yield { heard: result.words, offsetMs, endMs, language: languageCode(result.language) };
  }
}

/**
 * An audio or video file as timestamped lines of Whisper's text, names fixed
 * from the dictionary. No cleanup model: the client's model does better with a
 * whole meeting than a 4B one does with each 30 seconds of it. `from`/`to`
 * (seconds) take one stretch of the file; `words` gives each word's start and
 * end instead of lines, to cut a clip on, MAX_WORDS a call. `progress` hears
 * how many seconds of the stretch are done after each piece.
 */
export async function transcribe(
  path: string,
  log: (m: string) => void,
  { from, to }: { from?: number; to?: number } = {},
  words = false,
  choice: ModelChoice = {},
  progress?: Progress,
): Promise<string> {
  requireFile(path, "File");
  const nothing = async () => {
    const length = Math.round((await probe(await oneClock(path))).seconds);
    return new Error(
      `Nothing to transcribe from ${from ?? 0}s to ${to === undefined ? "the end" : `${to}s`}: ${path} is ${length}s.`,
    );
  };
  if (to !== undefined && to <= (from ?? 0)) throw await nothing();
  // Only the stretch asked for is decoded: an 8-hour file is about 920 MB of PCM (#332).
  const audio: PcmAudio = await sounded(path, async () =>
    loadAudio(await oneClock(path), {
      signal: callSignal(),
      ...(from !== undefined && from > 0 ? { from } : {}),
      ...(to === undefined ? {} : { to }),
    }),
  );
  const rate = audio.sampleRate;
  if (!audio.samples.length) throw await nothing();
  const startMs = (Math.max(0, Math.round((from ?? 0) * rate)) / rate) * 1000;
  // A whisper-server per call, since two requests can run at once.
  const picked = await enginesFor(audio, choice, log);
  const { engines } = picked;
  const spell = speller(log, picked.language);
  note(path, onlyEnglish(picked.model, picked.language));
  try {
    const lines: string[] = [];
    const timed: AsrWord[] = [];
    let count = 0;
    // How long each language was heard for, in ms, when each piece is detected alone.
    const spoken = new Map<string, number>();
    const totalS = audio.samples.length / rate;
    const lastMs = startMs + (audio.samples.length / rate) * 1000;
    for await (const { heard, offsetMs, endMs, language } of hear(audio, startMs, engines)) {
      progress?.((endMs - startMs) / 1000, totalS, `heard to ${clock(endMs)} of ${clock(lastMs)}`);
      if (language) spoken.set(language, (spoken.get(language) ?? 0) + endMs - offsetMs);
      if (words) {
        timed.push(...timedWords(heard, offsetMs));
        // A full page, once phrases are made one: the rest of the file waits for the next call, unheard.
        if (timed.length > MAX_WORDS && spellRun(timed, spell, IN_MS).length > MAX_WORDS) break;
        continue;
      }
      count += timedWords(heard, offsetMs).length;
      for (const line of timedLines(heard, offsetMs)) {
        const text = spell(line.text);
        if (text) lines.push(`[${clock(line.atMs)}] ${text}`);
      }
    }
    const { page, next } = wordPage(spellRun(timed, spell, IN_MS));
    for (const w of page) {
      lines.push(`[${fineClock(w.startMs)}-${fineClock(w.endMs)}] ${w.word}`);
    }
    count += page.length;
    // Where what's printed ends: the next call's `from` when it stopped early.
    const endMs = next === undefined ? lastMs : next * 1000;
    const span =
      from === undefined && to === undefined && next === undefined
        ? `${Math.round(audio.samples.length / rate / 60)} min`
        : `${clock(startMs)}-${clock(endMs)}`;
    // An English-only model calls everything English, so it hasn't heard which language it was.
    const blind = picked.language === "auto" && englishOnly(picked.model);
    const notes = languageNotes(picked, picked.language === "auto" && !blind ? spoken : undefined);
    // Which language and model, when the call picked them or the language was detected.
    const how =
      choice.model || choice.language || picked.detected || notes.heard || blind
        ? `, ${notes.heard ?? WHISPER_LANGUAGES.get(picked.language) ?? picked.language}${picked.detected ? " (detected)" : ""} with ${picked.model}`
        : "";
    // Speaking pace over the whole stretch, pauses included, as style-match compares it.
    const minutes = (endMs - startMs) / 60_000;
    const pace = `, ${count} words, ${Math.round(count / minutes)} a minute`;
    const caution = notes.caution ? `${notes.caution}\n\n` : "";
    const more = next === undefined ? "" : moreLine(next, to);
    return lines.length
      ? `${caution}${path} (${span}${how}${pace})\n\n${lines.join("\n")}${more}`
      : `${path} (${span}${how}): no speech found.`;
  } finally {
    await engines.close();
  }
}

/** A tool's `model` and `language`, each only if given. */
export const choiceOf = (a: Record<string, unknown>): ModelChoice => ({
  ...(a.model === undefined ? {} : { model: String(a.model) }),
  ...(a.language === undefined ? {} : { language: String(a.language).toLowerCase() }),
  ...(a.silence == null ? {} : { silence: Number(a.silence) }),
});

/** `choiceOf` for a call with a `path`, which has nowhere to keep a `silence` level: refuses one. */
export function pathChoiceOf(a: Record<string, unknown>): ModelChoice {
  if (a.silence != null) {
    throw new Error(
      "`silence` goes with a `project`, which keeps it: give a `project`, or leave `silence` out.",
    );
  }
  return choiceOf(a);
}
