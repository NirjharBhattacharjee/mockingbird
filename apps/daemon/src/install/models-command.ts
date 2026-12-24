import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
  ASR_MODEL_SETTING,
  DEFAULT_ASR_MODEL,
  englishOnly,
  findAsrModel,
  isWhisperFile,
  languageModels,
  mockingbirdHome,
  savedModelFor,
  spokenLanguage,
  WHISPER_LANGUAGES,
} from "../runtime.ts";
import type { ModelFile } from "./download.ts";

export type ModelsDeps = {
  home?: string;
  /** Where the Whisper files are; `~/.mockingbird/models` by default. */
  modelsDir?: string;
  out?: (line: string) => void;
  log?: (message: string) => void;
  env?: Record<string, string | undefined>;
};

/**
 * Saves a setting in data.db. install/ can't open the store, so cli.ts
 * passes this in, as it does the dictionary count for `status` (#723).
 */
export type SaveSetting = (
  key: string,
  value: string | undefined,
  home: string,
  log: (message: string) => void,
) => void;

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** `ggml-large-v3-turbo-q8_0.bin` → `large-v3-turbo Q8_0`. */
export function speechName(file: string): string {
  return file
    .replace(/^ggml-/, "")
    .replace(/\.bin$/, "")
    .replace(/-(q\d\w*|f16)$/i, (_, quant: string) => ` ${quant.toUpperCase()}`);
}

export type SpeechModel = {
  name: string;
  file: string;
  size: number;
  inUse: boolean;
  isDefault: boolean;
};

/**
 * The Whisper files in models/, largest first. The one in use is what
 * transcription picks: the environment, then the saved choice, then the
 * default.
 */
export function listModels(deps: ModelsDeps = {}): SpeechModel[] {
  const env = deps.env ?? process.env;
  const home = deps.home ?? mockingbirdHome(env);
  const dir = deps.modelsDir ?? join(home, "models");
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter(isWhisperFile);
  } catch {
    // No models folder yet: `mockingbird models pull` makes it.
  }
  let inUse: string | undefined;
  try {
    const saved = savedModelFor(spokenLanguage(env), home, dir);
    inUse = basename(findAsrModel(dir, env.MOCKINGBIRD_ASR_MODEL, () => {}, saved));
  } catch {
    // None installed: nothing is in use.
  }
  // A ".en" model only knows English, so it's no choice in another language,
  // unless it's the one in use: that is what the startup warning is about.
  if (spokenLanguage(env) !== "en")
    files = files.filter((file) => !englishOnly(file) || file === inUse);
  // An entry that can't be read (a broken link, a file deleted meanwhile) is
  // left out rather than failing the whole list.
  return files
    .flatMap((file) => {
      try {
        return [{ file, size: statSync(join(dir, file)).size }];
      } catch {
        return [];
      }
    })
    .map(({ file, size }) => ({
      name: speechName(file),
      file,
      size,
      inUse: file === inUse,
      isDefault: file === DEFAULT_ASR_MODEL,
    }))
    .sort((a, b) => b.size - a.size);
}

export const MODELS_USAGE =
  "usage: mockingbird models | models use <file> [--language <code>] | models use --default [--language <code>]\n" +
  "       models pull [<name or URL> [--sha256 <hex>] [--as <ggml-name.bin>]] | models pull chrome | models pull modnet";

/** Where `models pull <name>` finds an official model: whisper.cpp's own Hugging Face repo. */
const OFFICIAL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";

/**
 * A model to download, from a name (`large-v3-turbo`, `ggml-small.bin`) or
 * an https URL, with the sha256 it must match (#143). Hugging Face gives a
 * file's sha256 and the commit it's at in its headers, so a name or a
 * Hugging Face URL needs nothing else, and the download is pinned to that
 * commit. Any other URL needs `sha256`.
 */
export async function resolveModel(
  spec: string,
  { sha256, as, fetch: get = fetch }: { sha256?: string; as?: string; fetch?: typeof fetch } = {},
): Promise<ModelFile & { bytes?: number }> {
  const url = /^https?:\/\//.test(spec)
    ? // A Hugging Face page link (/blob/) is the viewer; /resolve/ is the file.
      spec.replace(/^(https:\/\/(?:huggingface\.co|hf\.co)\/[^/]+\/[^/]+)\/blob\//, "$1/resolve/")
    : `${OFFICIAL}ggml-${spec.replace(/^ggml-/, "").replace(/\.bin$/, "")}.bin`;
  if (!url.startsWith("https://"))
    throw new Error(`${spec}: only https downloads, so the file can't be swapped on the way`);
  const file = as ?? decodeURIComponent(basename(new URL(url).pathname));
  if (!isWhisperFile(file)) {
    throw new Error(
      `${file} isn't named like a Whisper model; give it a name with --as ggml-<name>.bin`,
    );
  }
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new Error(`--sha256 takes the 64 hex digits of the file's SHA-256`);
  }
  // Not followed: Hugging Face's own reply carries the checksum, the CDN's doesn't.
  const head = await get(url, { method: "HEAD", redirect: "manual" });
  if (head.status === 404 || head.status === 401)
    throw new Error(`no model at ${url} (HTTP ${head.status})`);
  // Only Hugging Face's own reply is trusted for a checksum: any server can
  // send these headers, and one that names its own sha256 proves nothing.
  const fromHf = ["huggingface.co", "hf.co"].includes(new URL(url).host);
  const linked = fromHf ? head.headers.get("x-linked-etag")?.replace(/"/g, "") : undefined;
  const known = linked && /^[0-9a-f]{64}$/i.test(linked) ? linked.toLowerCase() : undefined;
  if (sha256 && known && sha256.toLowerCase() !== known) {
    throw new Error(`${url}'s SHA-256 is ${known}, not the ${sha256} given`);
  }
  const expected = sha256?.toLowerCase() ?? known;
  if (!expected) {
    throw new Error(
      `${url} doesn't say its SHA-256; give the one its publisher lists with --sha256`,
    );
  }
  const commit = fromHf ? head.headers.get("x-repo-commit") : null;
  return {
    name: speechName(file),
    file,
    // Pinned to the commit checked, whatever branch or tag the link named.
    url:
      commit && /^[0-9a-f]{7,40}$/.test(commit)
        ? url.replace(/\/resolve\/[^/]+\//, `/resolve/${commit}/`)
        : url,
    sha256: expected,
    bytes: Number(head.headers.get("x-linked-size")) || undefined,
  };
}

/**
 * `mockingbird models` lists the Whisper models; `models use <file>` picks
 * the one transcription uses, and `models use --default` goes back.
 */
export function modelsCommand(
  args: string[],
  deps: ModelsDeps & { saveSetting: SaveSetting },
): number {
  const env = deps.env ?? process.env;
  const home = deps.home ?? mockingbirdHome(env);
  const out = deps.out ?? ((l: string) => console.log(l));
  const log = deps.log ?? ((m: string) => console.error(m));

  if (args.length === 0) {
    const models = listModels(deps);
    if (models.length === 0) {
      out("No transcription model yet. `mockingbird models pull` downloads one.");
      return 0;
    }
    const width = Math.max(...models.map((m) => m.file.length)) + 2;
    out(`${"model".padEnd(width)}size`);
    for (const m of models) {
      const mark = [m.inUse && "in use", m.isDefault && "default"].filter(Boolean).join(", ");
      out(`${m.file.padEnd(width)}${gb(m.size).padEnd(9)}${mark}`.trimEnd());
    }
    const mapped = languageModels(home);
    if (mapped.length) {
      out("\nBy language:");
      for (const [language, file] of mapped) out(`  ${language.padEnd(4)}${file}`);
    }
    out(
      "\nSwitch with `mockingbird models use <file>` (`--language <code>` for one language);" +
        " `--default` goes back.",
    );
    return 0;
  }

  // Read as MOCKINGBIRD_LANGUAGE is: lower case, region dropped (de-DE is de).
  const language = args.includes("--language")
    ? args[args.indexOf("--language") + 1]?.toLowerCase().split(/[-_]/)[0]
    : undefined;
  const rest = language
    ? args.filter(
        (_, i) => i !== args.indexOf("--language") && i !== args.indexOf("--language") + 1,
      )
    : args;
  const [verb, choice, ...extra] = rest;
  if (verb !== "use" || !choice || extra.length > 0 || (args.includes("--language") && !language)) {
    log(MODELS_USAGE);
    return 2;
  }
  if (language && !WHISPER_LANGUAGES.has(language)) {
    log(`${language} isn't a language Whisper knows; use a code like bn, de or hi.`);
    return 2;
  }
  let model: string | undefined;
  if (choice !== "--default") {
    const dir = deps.modelsDir ?? join(home, "models");
    if (!isWhisperFile(choice) || !existsSync(join(dir, choice))) {
      log(`${choice} isn't in ${dir}. \`mockingbird models\` lists the ones that are.`);
      return 1;
    }
    model = choice;
  }
  const key = language ? `${ASR_MODEL_SETTING}.${language}` : ASR_MODEL_SETTING;
  deps.saveSetting(key, model, home, log);
  log(
    language
      ? `transcription model for ${language}: ${model ?? "the one for every language"}`
      : `transcription model: ${model ?? "the default"}`,
  );
  if (env.MOCKINGBIRD_ASR_MODEL) {
    log(
      `note: MOCKINGBIRD_ASR_MODEL=${env.MOCKINGBIRD_ASR_MODEL} is set in this shell and wins over this choice.`,
    );
  }
  return 0;
}
