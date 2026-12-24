import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { callSignal } from "@mockingbird/motion/children";

/** What the call this runs in has to tell the agent of the words it used: each note by itself and its source. */
const calls = new AsyncLocalStorage<Map<string, string>>();
/** What's been told, so a source's note comes with the first result that uses its words and not with every one. */
const told = new Set<string>();

/** Has the call this runs in open its result with `text`, about the words of `source`. */
export function note(source: string, text: string | undefined): void {
  if (text) calls.getStore()?.set(`${resolve(source)}\n${text}`, text);
}

/**
 * `run`, its result opened with the notes made while it ran that no result
 * has had yet; an error has them after it, since words made up are why a
 * quote isn't found. It's round every tool, so whichever one uses the words
 * says so (#884). In captions the note is a block with no time, which
 * `parseSrt` leaves out.
 */
export const noted =
  <A extends unknown[]>(run: (...args: A) => Promise<string>) =>
  (...args: A): Promise<string> => {
    const notes = new Map<string, string>();
    const fresh = () => {
      // A cancelled call's result reaches nobody.
      if (callSignal()?.aborted) return [];
      const left = [...notes].filter(([key]) => !told.has(key));
      for (const [key] of left) told.add(key);
      return [...new Set(left.map(([, text]) => text))];
    };
    return calls.run(notes, async () => {
      try {
        const said = await run(...args);
        return [...fresh(), said].join("\n\n");
      } catch (error) {
        const more = fresh();
        if (!more.length) throw error;
        const why = error instanceof Error ? error.message : String(error);
        throw new Error([why, ...more].join("\n\n"), { cause: error });
      }
    });
  };
