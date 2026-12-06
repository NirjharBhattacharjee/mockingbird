import { WHISPER_LANGUAGES } from "../runtime.ts";

const name = (code: string) => WHISPER_LANGUAGES.get(code) ?? code;
const minutes = (ms: number) => (ms < 30_000 ? "<1 min" : `${Math.round(ms / 60_000)} min`);

/**
 * What a transcript says about its language (#320). `spoken` is how long
 * each language was heard, in ms, when each piece was detected alone; it
 * becomes `heard`, most first. More than one language there, or samples
 * that detection held to one language but disagreed on, give a `caution`
 * to open the result with: Whisper held to the wrong language guesses or
 * translates, so those words aren't safe to cut on.
 */
export function languageNotes(
  { language, samples = [] }: { language: string; samples?: string[] },
  spoken?: Map<string, number>,
): { heard?: string; caution?: string } {
  const advice =
    "Don't cut on this transcript: call transcribe again with `language` set to what's spoken and a `model` for it (`mockingbird models` lists them).";
  if (spoken?.size) {
    const heard = [...spoken]
      .sort((a, b) => b[1] - a[1])
      .map(([code, ms]) => `${name(code)} ${minutes(ms)}`)
      .join(", ");
    if (spoken.size === 1) return { heard };
    return { heard, caution: `Caution: more than one language heard (${heard}). ${advice}` };
  }
  if (new Set(samples).size > 1) {
    const said = samples.map(name).join(", ");
    return {
      caution: `Caution: samples across the speech sounded like ${said}, and all of it was heard as ${name(language)}. ${advice}`,
    };
  }
  return {};
}
