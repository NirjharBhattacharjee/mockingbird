import type { WorkspaceThread } from "@mockingbird/store";
import { load } from "@mockingbird/timeline";
import type { CaptionWord, CaptionWords } from "@mockingbird/wire";
import type { AskEngine } from "./engine.ts";
import { videos } from "./projects.ts";
import { type Context, Refuse } from "./runs.ts";

/**
 * A video's caption words, for fixing one heard wrong by hand (#408). The
 * words are heard and kept by the engine, so the thread's engine is asked
 * for them, with the video's fixes in, as an agent would ask.
 */

const NO_VIDEO = "That video isn't in this thread. Reload the page.";
const NO_CAPTIONS = "This video has no captions.";
const UNHEARD =
  "The words couldn't be read. Ask the agent to transcribe the video, and it can say what went wrong.";

/** The engine's word list (`wordList` in packages/timeline): time, clip, at and word, a tab between. */
export function parseWords(text: string): CaptionWord[] {
  return text
    .split("\n")
    .slice(1)
    .flatMap((line) => {
      const [time = "", clip = "", at = "", ...word] = line.split("\t");
      const [m = "0", s = "0"] = time.split(":");
      const t = Number(m) * 60 + Number(s);
      const w = word.join("\t");
      const sound = clip !== "" && w !== "" && Number.isFinite(t) && Number(at) >= 0;
      return sound ? [{ clip, at: Number(at), t, word: w }] : [];
    });
}

export function captionWords(ctx: Context, ask: AskEngine) {
  return async (t: WorkspaceThread, url: URL): Promise<CaptionWords> => {
    let file: string | undefined;
    try {
      file = videos(t.dir).find((v) => v.name === url.searchParams.get("video"))?.file;
    } catch {
      // A thread whose folder is gone has no videos.
    }
    if (!file) throw new Refuse(404, NO_VIDEO);
    let captioned = false;
    try {
      captioned = !!load(file).project.captions;
    } catch {
      // A damaged project file has none to show; the timeline says what's wrong with it.
    }
    if (!captioned) throw new Refuse(404, NO_CAPTIONS);
    const engine = ctx.servers.mockingbird;
    if (!engine) throw new Refuse(500, UNHEARD);
    try {
      const text = await ask({
        engine,
        dir: t.dir,
        name: "transcribe",
        args: { project: file, words: true },
      });
      return { words: parseWords(text) };
    } catch (error) {
      console.error(`mockingbird: a video's words weren't read: ${(error as Error).message}`);
      throw new Refuse(502, UNHEARD);
    }
  };
}
