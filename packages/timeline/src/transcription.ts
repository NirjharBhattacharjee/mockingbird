import { clean, fail, maybe, num, obj, str } from "./index.ts";

/** The model, language and silence level a project's words are heard with. */
export type Transcription = { model?: string; language?: string; silence?: number };

/**
 * The project's `transcription`: a model's file name in models/ (no folder),
 * a Whisper language code or auto, and the level in dBFS below which sound
 * counts as a pause between words (#351), checked for shape here; the engine
 * checks the model is there and the code is one Whisper knows.
 */
export function transcription(v: unknown): Transcription {
  const o = obj(v, "transcription", ["model", "language", "silence"]);
  return clean({
    model: maybe(o.model, (m) => {
      const file = str(m, "transcription.model");
      if (!/^[^/\\]+\.bin$/.test(file))
        fail(`transcription.model is a file name in models/, like ggml-large-v3.bin; got ${file}`);
      return file;
    }),
    language: maybe(o.language, (l) => {
      const code = str(l, "transcription.language");
      if (!/^(auto|[a-z]{2,3})$/.test(code))
        fail(`transcription.language is a Whisper code like en or de, or auto; got ${code}`);
      return code;
    }),
    silence: maybe(o.silence, (n) => num(n, "transcription.silence", -90, -10)),
  });
}
