import { tmpdir } from "node:os";
import { clearStale, DAY } from "@mockingbird/video";
import { KINDS } from "./inspect/still-folder.ts";

/** What a stopped job leaves in the temp folder, cleared later (#1359). */

/**
 * The working folders mockingbird makes there: `mockingbird-<one of these>-`,
 * then mkdtemp's six. `test/leftovers.test.ts` finds one that's missing.
 */
export const WORK = [
  ...["batches", "chrome", "draft", "frame", "motion", "ocr"],
  ...["render", "screen", "segments", "speech"],
];

/** Stills made outside a thread. A chat or an edit may still point at one, so they're kept longer. */
export const STILLS: readonly string[] = KINDS;

const NAME = new RegExp(`^mockingbird-(${[...WORK, ...STILLS].join("|")})-[A-Za-z0-9]{6}$`);

/** The most folders one start removes; the rest go at the next. */
const MOST = 500;

/** Removes the working folders in `dir` that nothing has used for two days, and stills for thirty. */
export function clearLeftovers(dir = tmpdir(), most = MOST): Promise<number> {
  const ageOf = (name: string) => {
    const kind = NAME.exec(name)?.[1];
    if (kind) return (STILLS.includes(kind) ? 30 : 2) * DAY;
  };
  return clearStale(dir, ageOf, most);
}

let asked = false;

/** `clearLeftovers`, once in this process, after the server that asked has had time to answer. */
export function clearLeftoversSoon(): void {
  if (asked) return;
  asked = true;
  setTimeout(() => void clearLeftovers(), 2000).unref();
}
