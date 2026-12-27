import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { openStore } from "@mockingbird/store";

export function requireFile(path: string, what: string, hint = ""): string {
  if (!existsSync(path)) throw new Error(`${what} not found at ${path}${hint}`);
  return path;
}

/** A network share (`\\server\share` on Windows), never looked at: that would be a call out. */
export const share = (full: string) =>
  process.platform === "win32" && /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(full);

/** Whether a file is at `full`; a folder in its place isn't one. Undefined for one that can't be looked at, which isn't said to be gone. */
export function isThere(full: string): boolean | undefined {
  if (share(full)) return;
  try {
    return statSync(full, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return; // a folder on the way that can't be read
  }
}

/** render names a draft `<project>-draft-N.mp4` and a full render `<project>-render-N.mp4`. */
export const DRAFT = /-draft-\d+\.[^./]+$/i;

/** What `track` calls a matte it writes for a page (#976): a file to draw with, never a render to show. */
export const MATTE = /-matte\.mp4$/i;

/** Refuses an `out` named like a matte: a thread's page never shows one, so the video would seem lost. */
export function notMatte(out: string): void {
  if (MATTE.test(out)) {
    throw new Error(
      `${out} is named like a matte (-matte.mp4), which the workspace doesn't show as a video. Give \`out\` another name.`,
    );
  }
}

/**
 * Refuses an `out` named like a draft: the workspace keeps only a video's newest draft and
 * deletes the rest (#426). Or like a matte.
 */
export function notDraft(out: string): void {
  notMatte(out);
  if (DRAFT.test(out)) {
    throw new Error(
      `${out} is named like a preview (-draft-N), and the workspace deletes older previews. Give \`out\` another name.`,
    );
  }
}

/**
 * Whisper `large-v3` on an Apple Silicon Mac, where it runs on the GPU.
 * Measured against the distilled `large-v3-turbo`: turbo
 * writes South Asian and East Asian names phonetically ("Nurj Harbada
 * Charjee"), large-v3 spells them ("Nirjhar Bhattacharjee") with no help.
 * It's slower, which matters less for a file than it did for dictation
 * (docs/MODELS.md).
 */
export const MAC_ASR_MODEL = "ggml-large-v3-q5_0.bin";

/**
 * Whisper `small`, Q5_1, wherever whisper-server runs on the CPU: Windows,
 * Linux and Intel Macs. On a 2-core Windows runner, 60 s of speech took 30 s
 * with it and 157 s with large-v3, which would make an hour of video take
 * 2.6 hours (#202). It's 190 MB, multilingual, and about 3 points of WER
 * behind; names lean on the dictionary more. A faster PC can `models use`
 * a larger one.
 */
export const CPU_ASR_MODEL = "ggml-small-q5_1.bin";

/** The model `models pull` downloads and a call uses when none is chosen. */
export const DEFAULT_ASR_MODEL =
  `${process.platform}-${process.arch}` === "darwin-arm64" ? MAC_ASR_MODEL : CPU_ASR_MODEL;

export const SETUP_HINT = "\nRun `mockingbird models pull` to download it.";

/**
 * Earlier defaults, best first. An install from before the default changed has
 * one of these and not the new one; it keeps transcribing with it until
 * `mockingbird models pull` is run, rather than not starting at all.
 */
const FALLBACK_ASR_MODELS = [
  MAC_ASR_MODEL,
  "ggml-large-v3-turbo-q8_0.bin",
  "ggml-large-v3-turbo-q5_0.bin",
  "ggml-medium.en-q5_0.bin",
  "ggml-small.en-q5_1.bin",
  "ggml-base.en.bin",
];

/** A Whisper model built for English alone: `ggml-base.en.bin`, `ggml-small.en-q5_1.bin`. */
export const englishOnly = (file: string) => /\.en[.-]/.test(basename(file));

/** A Whisper model file in models/: `ggml-*.bin`, a name and not a path. */
export const isWhisperFile = (name: string) =>
  /^ggml-[^/]+\.bin$/.test(name) && !name.includes("..");

/**
 * The Whisper model to load. One named in MOCKINGBIRD_ASR_MODEL has to exist;
 * without it, the one `mockingbird models use <file>` saved, then the default,
 * or else the best earlier default that's installed. A saved file that's since
 * been deleted falls through with a warning: transcribing shouldn't stop over it.
 */
export function findAsrModel(
  models: string,
  configured: string | undefined,
  log: (message: string) => void,
  saved?: string,
): string {
  if (configured) {
    return requireFile(
      // A path, with either separator (Windows writes C:\...), or a name in models/.
      /[\\/]/.test(configured) ? configured : join(models, configured),
      "Whisper model",
      "\nMOCKINGBIRD_ASR_MODEL names it: point it at a ggml-*.bin model, or unset it to use the default.",
    );
  }
  if (saved) {
    if (isWhisperFile(saved) && existsSync(join(models, saved))) return join(models, saved);
    log(`warning: the transcription model you picked, ${saved}, isn't in ${models} anymore.`);
  }
  const preferred = join(models, DEFAULT_ASR_MODEL);
  if (existsSync(preferred)) return preferred;
  const fallback = FALLBACK_ASR_MODELS.map((name) => join(models, name)).find(existsSync);
  if (!fallback) return requireFile(preferred, "Whisper model", SETUP_HINT);
  log(
    `warning: ${DEFAULT_ASR_MODEL} isn't downloaded, so ${fallback} is used instead.\n` +
      "Run `mockingbird models pull` to download it.",
  );
  return fallback;
}

/** The setting `mockingbird models use` writes. */
export const ASR_MODEL_SETTING = "asr_model";

/** Settings from data.db in one open; undefined for any that's unset, or all of them if data.db can't be read. */
export function savedSettings(keys: string[], home = mockingbirdHome()): (string | undefined)[] {
  if (!existsSync(join(home, "data.db"))) return keys.map(() => undefined);
  try {
    const store = openStore(join(home, "data.db"));
    try {
      return keys.map((key) => store.setting(key));
    } finally {
      store.close();
    }
  } catch {
    return keys.map(() => undefined);
  }
}

/** A setting from data.db, or undefined if there's none or data.db can't be read. */
export const savedSetting = (key: string, home = mockingbirdHome()) =>
  savedSettings([key], home)[0];

/**
 * `~/.mockingbird`, or MOCKINGBIRD_HOME: models and data.db. Under a test
 * runner (Bun sets NODE_ENV=test) it refuses the default: the root bunfig.toml
 * preload sets MOCKINGBIRD_HOME, and `bun test` run from a package's folder
 * skips it (#841). Engines a test starts inherit both variables.
 */
export const mockingbirdHome = (env = process.env) => {
  if (env.MOCKINGBIRD_HOME) return env.MOCKINGBIRD_HOME;
  if (env.NODE_ENV === "test") {
    throw new Error(
      "A test is about to use the real ~/.mockingbird. Run `bun test` from the repo root, whose bunfig.toml gives tests a throwaway home, or set MOCKINGBIRD_HOME.",
    );
  }
  return join(homedir(), ".mockingbird");
};

/**
 * The languages Whisper knows: the code it takes, and the name its replies
 * use ("german" for de), as whisper.cpp's `g_lang` lists them.
 */
export const WHISPER_LANGUAGES = new Map(
  `en english zh chinese de german es spanish ru russian ko korean fr french ja japanese
  pt portuguese tr turkish pl polish ca catalan nl dutch ar arabic sv swedish it italian
  id indonesian hi hindi fi finnish vi vietnamese he hebrew uk ukrainian el greek ms malay
  cs czech ro romanian da danish hu hungarian ta tamil no norwegian th thai ur urdu
  hr croatian bg bulgarian lt lithuanian la latin mi maori ml malayalam cy welsh sk slovak
  te telugu fa persian lv latvian bn bengali sr serbian az azerbaijani sl slovenian
  kn kannada et estonian mk macedonian br breton eu basque is icelandic hy armenian
  ne nepali mn mongolian bs bosnian kk kazakh sq albanian sw swahili gl galician mr marathi
  pa punjabi si sinhala km khmer sn shona yo yoruba so somali af afrikaans oc occitan
  ka georgian be belarusian tg tajik sd sindhi gu gujarati am amharic yi yiddish lo lao
  uz uzbek fo faroese ht haitian_creole ps pashto tk turkmen nn nynorsk mt maltese
  sa sanskrit lb luxembourgish my myanmar bo tibetan tl tagalog mg malagasy as assamese
  tt tatar haw hawaiian ln lingala ha hausa ba bashkir jw javanese su sundanese yue cantonese`
    .split(/\s+/)
    .flatMap((word, i, all) =>
      i % 2 ? [] : [[word, (all[i + 1] ?? "").replace("_", " ")] as const],
    ),
);

/** The code for a name Whisper's reply gives ("german" → de), if it's one it knows. */
export function languageCode(name: string | undefined): string | undefined {
  const wanted = name?.trim().toLowerCase();
  for (const [code, known] of WHISPER_LANGUAGES)
    if (known === wanted || code === wanted) return code;
  return undefined;
}

/**
 * The language spoken: MOCKINGBIRD_LANGUAGE, a Whisper code like "de", or
 * "auto" to detect it on every chunk. English if unset. A region is
 * dropped ("pt-BR" is "pt"). Whisper takes a code it doesn't know without
 * complaint and garbles the speech, so one it doesn't know falls back to
 * English with a warning.
 */
export function spokenLanguage(env = process.env, log: (message: string) => void = () => {}) {
  const set = env.MOCKINGBIRD_LANGUAGE?.trim().toLowerCase() || "en";
  const language = set.split(/[-_]/)[0] as string;
  if (language === "auto" || WHISPER_LANGUAGES.has(language)) return language;
  log(
    `warning: MOCKINGBIRD_LANGUAGE=${set} isn't a language Whisper knows, so English is used. ` +
      'Set it to a code like "de" or "hi", or "auto".',
  );
  return "en";
}

/**
 * The model saved for `language` (`models use <file> --language bn`), or
 * else the one saved for every language (#143).
 */
export function savedModelFor(
  language: string,
  home = mockingbirdHome(),
  models = join(home, "models"),
): string | undefined {
  // Both settings in one open of data.db.
  const [own, general] = savedSettings(
    [
      language === "auto" ? ASR_MODEL_SETTING : `${ASR_MODEL_SETTING}.${language}`,
      ASR_MODEL_SETTING,
    ],
    home,
  );
  // One that's since been deleted gives way to the choice for every language.
  const there = language !== "auto" && own && isWhisperFile(own) && existsSync(join(models, own));
  return there ? own : general;
}

/** The models saved for one language each, as [code, file] (`models use <file> --language`). */
export function languageModels(home = mockingbirdHome()): [string, string][] {
  if (!existsSync(join(home, "data.db"))) return [];
  try {
    const store = openStore(join(home, "data.db"));
    try {
      return [...WHISPER_LANGUAGES.keys()].flatMap((code): [string, string][] => {
        const file = store.setting(`${ASR_MODEL_SETTING}.${code}`);
        return file ? [[code, file]] : [];
      });
    } finally {
      store.close();
    }
  } catch {
    return [];
  }
}

/** What one call asked for: a model file in models/, and a language code or "auto". */
export type ModelChoice = { model?: string; language?: string; silence?: number };

/** `env` with a call's model and language over the settings, as a transcription reads them. */
export function choiceEnv<E extends Record<string, string | undefined>>(
  choice: ModelChoice,
  env: E,
) {
  return {
    ...env,
    ...(choice.model ? { MOCKINGBIRD_ASR_MODEL: choice.model } : {}),
    ...(choice.language ? { MOCKINGBIRD_LANGUAGE: choice.language } : {}),
  };
}

/** Throws unless `choice` names a file in models/, a language Whisper knows and a silence level from -90 to -10 dB. */
export function checkChoice(choice: ModelChoice): void {
  if (choice.model !== undefined && !isWhisperFile(choice.model)) {
    throw new Error(
      `model takes a file name in models/, like ggml-large-v3-turbo.bin; got ${choice.model}`,
    );
  }
  if (
    choice.language !== undefined &&
    choice.language !== "auto" &&
    !WHISPER_LANGUAGES.has(choice.language)
  ) {
    throw new Error(
      `language takes a code Whisper knows, like en, bn or de, or auto; got ${choice.language}`,
    );
  }
  const { silence } = choice;
  if (silence !== undefined && !(silence >= -90 && silence <= -10)) {
    throw new Error(`silence takes a level in dB from -90 to -10; got ${silence}`);
  }
}

/** The Whisper model file and language a transcription would use now. */
export function asrChoice(
  log: (message: string) => void = () => {},
  env = process.env,
): { whisperModel: string; language: string } {
  const models = join(mockingbirdHome(env), "models");
  // MOCKINGBIRD_ASR_MODEL takes a path, or a file name inside models/.
  const language = spokenLanguage(env, log);
  const saved = savedModelFor(language, mockingbirdHome(env));
  const whisperModel = findAsrModel(models, env.MOCKINGBIRD_ASR_MODEL, log, saved);
  return { whisperModel, language };
}
