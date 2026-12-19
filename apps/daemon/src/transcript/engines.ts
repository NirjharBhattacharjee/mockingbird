import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { AsrEngine } from "@mockingbird/asr";
import type { PcmAudio } from "@mockingbird/audio";
import type { SpeechSegment } from "@mockingbird/vad";
import { type Engines, freePort, startEngines } from "../install/whisper.ts";
import {
  checkChoice,
  choiceEnv,
  englishOnly,
  languageCode,
  languageModels,
  type ModelChoice,
  mockingbirdHome,
  spokenLanguage,
  WHISPER_LANGUAGES,
} from "../runtime.ts";

/**
 * Where to listen for the language: 30 s from the start of the first
 * speech, the speech nearest the middle of the audio, and the end of the
 * last, as [start, end) in samples. Fewer when they'd be the same stretch.
 */
export function samplePoints(segments: SpeechSegment[], rate: number): [number, number][] {
  const first = segments[0];
  const last = segments.at(-1);
  if (!first || !last) return [];
  const span = 30 * rate;
  const middle = (first.startSample + last.endSample) / 2;
  const centre = segments.reduce((best, s) =>
    Math.abs((s.startSample + s.endSample) / 2 - middle) <
    Math.abs((best.startSample + best.endSample) / 2 - middle)
      ? s
      : best,
  );
  // Round the middle of the speech, kept inside the segment nearest it: one
  // long segment is heard in its middle, not at its start again.
  const from = Math.max(centre.startSample, Math.min(middle - span / 2, centre.endSample - span));
  const points: [number, number][] = [
    [first.startSample, Math.min(first.endSample, first.startSample + span)],
    [from, Math.min(centre.endSample, from + span)],
    [Math.max(last.startSample, last.endSample - span), last.endSample],
  ];
  return points.filter(([from], i) => points.findIndex(([f]) => f === from) === i);
}

/** The language heard most often in `codes`; on a tie, the one heard first. */
export function majority(codes: string[]): string | undefined {
  const count = (c: string) => codes.filter((x) => x === c).length;
  return codes.reduce<string | undefined>(
    (best, c) => (best === undefined || count(c) > count(best) ? c : best),
    undefined,
  );
}

/**
 * The engines for one transcription (#143). A `model` or `language` given
 * for the call wins over MOCKINGBIRD_ASR_MODEL and MOCKINGBIRD_LANGUAGE, and
 * a language picks its model from the map `models use --language` keeps.
 * Left to detect the language with a map in place, it listens at the start,
 * middle and end of the speech (#320) with the saved global model (or, when
 * that only knows English, a multilingual one from the map), takes the
 * language heard most, then starts the language's model if it's another,
 * held to that language. Returns the language used (a code, or "auto"), the
 * model's file name and, when it detected, what each sample sounded like.
 */
export async function enginesFor(
  audio: PcmAudio,
  choice: ModelChoice,
  log: (message: string) => void,
  env: Record<string, string | undefined> = process.env,
  { dtw = false } = {},
): Promise<{
  engines: Engines;
  language: string;
  model: string;
  detected: boolean;
  samples?: string[];
}> {
  checkChoice(choice);
  const callEnv = choiceEnv(choice, env);
  const start = async (e: typeof callEnv) => {
    const engines = await startEngines(log, freePort(), e, { dtw });
    return { engines, language: spokenLanguage(e), model: basename(engines.model) };
  };
  let first = await start(callEnv);
  // A mapping to a model since deleted counts for nothing.
  const models = join(mockingbirdHome(env), "models");
  const mapped = languageModels(mockingbirdHome(env)).filter(([, file]) =>
    existsSync(join(models, file)),
  );
  if (
    choice.model ||
    first.language !== "auto" ||
    callEnv.MOCKINGBIRD_ASR_MODEL ||
    !mapped.length
  ) {
    return { ...first, detected: false };
  }
  // An English-only model can't tell German from English: detect with a
  // multilingual one from the map, or say detection can't run.
  const global = first.model;
  if (englishOnly(first.model)) {
    const other = mapped.find(([, file]) => !englishOnly(file))?.[1];
    if (!other) {
      log(
        `warning: ${first.model} only knows English, so the language can't be detected. ` +
          "Pick a multilingual model with `mockingbird models use`.",
      );
      return { ...first, detected: false };
    }
    await first.engines.close();
    first = await start({ ...callEnv, MOCKINGBIRD_ASR_MODEL: other });
  }
  // VAD finds the speech, Whisper names the language of each sample of it.
  const samples: string[] = [];
  try {
    const speech = await first.engines.detectSpeech(audio);
    for (const [from, to] of samplePoints(speech, audio.sampleRate)) {
      const sample = { sampleRate: audio.sampleRate, samples: audio.samples.subarray(from, to) };
      const code = languageCode((await first.engines.asr.transcribe(sample)).language);
      if (code) samples.push(code);
    }
  } catch (error) {
    // The caller never gets these engines, so they're closed here.
    await first.engines.close();
    throw error;
  }
  const code = majority(samples);
  if (!code) return { ...first, detected: false };
  // A language with no model of its own keeps the one for every language,
  // unless that one only knows English and this isn't English.
  const fallback = englishOnly(global) && code !== "en" ? first.model : global;
  const wanted = mapped.find(([c]) => c === code)?.[1] ?? fallback;
  if (wanted === first.model) {
    // The same model goes on, held to the language heard: left on auto,
    // each later chunk would be detected again, and could drift.
    const { asr } = first.engines;
    const held: AsrEngine = {
      model: asr.model,
      health: () => asr.health(),
      transcribe: (a, options) => asr.transcribe(a, { ...options, language: code }),
    };
    const engines = { ...first.engines, asr: held };
    return { ...first, engines, language: code, detected: true, samples };
  }
  await first.engines.close();
  log(`heard ${WHISPER_LANGUAGES.get(code)}: transcribing with ${wanted}`);
  return {
    ...(await start({ ...callEnv, MOCKINGBIRD_LANGUAGE: code, MOCKINGBIRD_ASR_MODEL: wanted })),
    detected: true,
    samples,
  };
}
