/** The first words said in a clip, from the word cache alone: nothing here listens to anything. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fixed, type Project, type Word, wordsIn } from "@mockingbird/timeline";
import { startsAgain } from "../../inspect/stream.ts";
import { asrChoice, choiceEnv, languageModels } from "../../runtime.ts";
import { heardFile, type Span, uncovered } from "../../transcript/words.ts";

/** How many words of a clip are given, and the most letters and bytes they may take: a Bangla letter is three. */
const [WORDS, LETTERS, BYTES] = [12, 90, 150];

/**
 * The first words said in a stretch of a file, for a project in `dir`, or undefined when they haven't
 * been heard. They're found under the name `sourceWords` keeps them by, the project's own
 * transcription choice and all, and come with the project's corrections. The dictionary's aren't
 * put in: reading it can write to data.db.
 */
export function wordsHeard(project: Project, dir: string) {
  const choice = project.transcription ?? {};
  const fixes = project.words?.map((f) => ({ ...f, path: resolve(dir, f.path) }));
  let named: { model: string; language: string } | undefined;
  return async (path: string, span: Span): Promise<string | undefined> => {
    try {
      if (!named) {
        const { whisperModel, language } = asrChoice(() => {}, choiceEnv(choice, process.env));
        const auto = () => `auto ${JSON.stringify(languageModels())}`;
        named = { model: whisperModel, language: language === "auto" ? auto() : language };
      }
      const again = await startsAgain(path);
      const file = heardFile(path, named.model, named.language, choice.silence, again);
      const heard: { covered: Span[]; words: Word[] } = JSON.parse(readFileSync(file, "utf8"));
      // Only as far as it's been heard: words after a gap aren't the ones that come next.
      const [gap] = uncovered([span], heard.covered);
      const to = gap ? gap.from : span.to;
      return opening(wordsIn({ from: span.from, to }, fixed(heard.words, fixes, path)));
    } catch {
      // Not heard yet, or no model to have heard it with.
      return undefined;
    }
  };
}

function opening(words: Word[]): string | undefined {
  const all = words.flatMap((w) => w.word.trim().split(/\s+/)).filter(Boolean);
  const some = all.slice(0, WORDS);
  while (some.length > 1 && Buffer.byteLength(some.join(" ")) > BYTES) some.pop();
  const said = some.join(" ");
  if (!said) return;
  const short = said.slice(0, LETTERS);
  return all.length > some.length || short !== said ? `${short.trimEnd()}…` : short;
}
