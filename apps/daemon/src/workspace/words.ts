import type { WorkspaceThread } from "@mockingbird/store";
import { CAPTIONS_Y, load, type Project } from "@mockingbird/timeline";
import type { Captioned, CaptionWord, CaptionWords } from "@mockingbird/wire";
import { type AskEngine, TOO_LONG } from "./engine.ts";
import { noVideo, videos } from "./projects.ts";
import { type Context, Refuse } from "./runs.ts";

/**
 * A video's caption words, for fixing one heard wrong by hand (#408). The
 * words are heard and kept by the engine, so the thread's engine is asked
 * for them, with the video's fixes in, as an agent would ask.
 */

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
      // `at` is below 0 for a word a J cut has said before its clip's picture.
      const sound =
        clip !== "" && w !== "" && Number.isFinite(t) && at !== "" && Number.isFinite(Number(at));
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
    if (!file) throw new Refuse(404, noVideo(t.dir, url.searchParams.get("video")));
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
      const args = { project: file, words: true };
      // No limit on hearing them, which can take minutes: only on the wait for its turn (#1360).
      const text = await ask({ engine, dir: t.dir, name: "transcribe", args, waitMs: 30_000 });
      return { words: parseWords(text) };
    } catch (error) {
      if (error instanceof Refuse) throw error;
      console.error(`mockingbird: a video's words weren't read: ${(error as Error).message}`);
      throw new Refuse(502, UNHEARD);
    }
  };
}

/** What a timeline says of its captions. */
export const captioned = (p: Project): Captioned => {
  // Ones a page draws have no line of the engine's to show or move (#974).
  const c = p.captions?.draw === false ? undefined : p.captions;
  return {
    captions: !!c,
    ...(p.captions?.draw === false && { captionsByPage: true as const }),
    ...(c && { captionsY: c.y ?? CAPTIONS_Y }),
    ...(p.captions && { fixes: JSON.stringify(p.words) }),
  };
};

const FIXING = "A word is being fixed. Try again once it's in.";
const STOPPED = "Fixing the word took too long, so it was stopped. Try again.";
// The video's words were heard when they were listed, so a fix is only an edit, a few seconds' work.
const FIX_LIMIT_MS = 60_000;

/**
 * A caption word fixed by hand (#408). Which word is said where is the
 * engine's to know, so its own `edit` makes the change, as an agent's would.
 * It finds the word by its clip and time when it gets there, so until it
 * has, nothing else may change the video: a trim meanwhile would put another
 * word at that time. `check` refuses such a change. An engine that's stuck is
 * stopped after `limitMs`, or the video would stay refused (#450).
 */
export function wordFixes(
  ctx: Context,
  ask: AskEngine,
  still: (id: string) => void,
  limitMs = FIX_LIMIT_MS,
) {
  const fixing = new Set<string>();
  const check = (id: string) => {
    if (fixing.has(id)) throw new Refuse(409, FIXING);
  };
  return {
    check,
    async fix(t: WorkspaceThread, file: string, ops: unknown[]): Promise<void> {
      still(t.id);
      check(t.id);
      const engine = ctx.servers.mockingbird;
      if (!engine) throw new Error("no engine");
      fixing.add(t.id);
      try {
        await ask({ engine, dir: t.dir, name: "edit", args: { project: file, ops }, limitMs });
      } catch (error) {
        if ((error as Error).message !== TOO_LONG) throw error;
        ctx.changed(); // it may have written the fix before it was stopped (#454)
        throw new Refuse(504, STOPPED);
      } finally {
        fixing.delete(t.id);
      }
    },
  };
}
export type WordFixes = ReturnType<typeof wordFixes>;
