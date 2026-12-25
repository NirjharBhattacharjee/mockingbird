import { resolve } from "node:path";
import { trackNote } from "../inspect/tracks.ts";
import { seconds } from "../mcp/args.ts";
import type { Progress, Tool } from "../mcp/types.ts";
import type { ModelChoice } from "../runtime.ts";
import { addEntries, formatEntry, readDictionary } from "./dictionary.ts";
import { choiceOf, pathChoiceOf, transcribe } from "./transcribe.ts";

export { noted } from "./notes.ts";

/**
 * transcribe and the dictionary. `project` reads a project's words from the
 * word cache; it lives with the project's edit ops, not here.
 */
export function transcriptTools(
  log: (m: string) => void,
  project: (
    file: string,
    choice: ModelChoice,
    progress?: Progress,
    words?: boolean,
  ) => Promise<string>,
): [transcribe: Tool, ...dictionary: Tool[]] {
  return [
    {
      name: "transcribe",
      description:
        "Transcribe an audio or video file on this Mac (anything ffmpeg reads: m4a, mp3, wav, mp4, mov, mkv) with mockingbird's local Whisper. Returns the text in lines timestamped [mm:ss], with names fixed from the user's dictionary. Takes a few minutes for an hour of English, longer for other languages, and sends progress as it goes when the call asks for it. `from`/`to` (seconds) transcribe one stretch only; `words: true` gives every word's start and end ([mm:ss.cc-mm:ss.cc] word) to cut a clip on, at most 400 words a call from a `path` (about three minutes of talk): the result then ends with the `from` to call again with. With `project` (an `edit` project file) instead of `path`: the words in its cut, clip by clip, each line at its time in the finished video, to read the edit and choose words for `cut_words`; with `words: true`, one word a line with its clip and the seconds into the clip it's said at, as fix_word's `clip` and `at`. A project's sources are heard once and kept, so this is quick after the first time. `model`, `language` and `silence` given with a project are kept on it, so cut_words, captions and render hear the same words.",
      inputSchema: {
        type: "object",
        properties: {
          project: { type: "string", description: "Absolute path to a project file from `edit`" },
          path: { type: "string", description: "Absolute path to the file" },
          from: { type: "number", description: "Start, in seconds from the start of the file" },
          to: { type: "number", description: "End, in seconds from the start of the file" },
          words: {
            type: "boolean",
            description: "One line per word, with start and end; with a project, its clip and at",
          },
          model: {
            type: "string",
            description:
              "A Whisper model file in models/ for this call (`mockingbird models` lists them), e.g. a Bangla fine-tune for a Bangla video. Default: the one picked for the language.",
          },
          language: {
            type: "string",
            description:
              "What's spoken, as a Whisper code (en, bn, de, hi, …) or auto. Default: the user's setting. On auto the result names every language heard, with minutes, and opens with a caution when it heard more than one: Whisper guesses or translates speech in a language it wasn't expecting, so don't cut on that transcript; call again with `language` and a `model` for it. Give it for mixed speech, like Bangla and English in one sentence, where detection guesses wrong.",
          },
          silence: {
            type: "number",
            description:
              "With a project: the level in dBFS (-90 to -10, default -35) below which sound counts as a pause between words, for word times and the gaps cut_words lands in. Lower it (e.g. -50) for a quiet room, raise it (e.g. -25) over steady background noise; audio_stats reports the noise floor. Kept on the project with model and language.",
          },
        },
      },
      run: async (a, call) => {
        if (a.project !== undefined) {
          if (a.from != null || a.to != null) {
            throw new Error("`from` and `to` go with a `path`, not a `project`.");
          }
          // A project's words come from the word cache, heard with its transcription or the user's settings.
          return project(resolve(String(a.project)), choiceOf(a), call?.progress, !!a.words);
        }
        if (a.path === undefined) throw new Error("Give a `path`, or a `project`.");
        const path = String(a.path);
        const said = await transcribe(
          path,
          log,
          { from: seconds(a.from), to: seconds(a.to) },
          !!a.words,
          pathChoiceOf(a),
          call?.progress,
        );
        return said + (await trackNote(path));
      },
    },
    {
      name: "dictionary_list",
      description: "The words mockingbird spells a particular way: names, places, jargon.",
      inputSchema: { type: "object", properties: {} },
      run: async () => readDictionary().map(formatEntry).join("\n") || "The dictionary is empty.",
    },
    {
      name: "dictionary_add",
      description:
        'Teach mockingbird a word for transcripts and captions: "Catppuccin", "Catppuccin (a colour theme)", or "cat puck => Catppuccin" (what it hears => what to write).',
      inputSchema: {
        type: "object",
        properties: { entry: { type: "string" } },
        required: ["entry"],
      },
      run: async (a) => addEntries(String(a.entry)),
    },
  ];
}
