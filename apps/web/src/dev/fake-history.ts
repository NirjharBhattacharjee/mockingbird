import type { ThreadVideo, Timeline } from "@mockingbird/wire";
import type { fakeCaptions } from "./fake-captions";

type Captions = ReturnType<typeof fakeCaptions>;

/**
 * Going back to a version in the fake: the timelines and the caption words
 * come back as they were then (#416, #408), as the server's do. A version is
 * noted just before the change that follows it, so it's the state that
 * change started from.
 */
export function fakeHistory(made: (thread: string) => ThreadVideo, captions: Captions) {
  const was = new Map<string, { timelines: Timeline[]; words: ReturnType<Captions["copy"]> }>();
  return {
    /** The video's state as of its newest version. */
    note(thread: string) {
      const v = made(thread);
      if (!v.versions[0]) return;
      const then = { timelines: structuredClone(v.timelines), words: captions.copy(thread) };
      was.set(`${thread}/${v.versions[0].id}`, then);
    },
    back(thread: string, version: string) {
      const v = made(thread);
      const to = v.versions.find((x) => x.id === version);
      if (!to) throw new Error("That version isn't there any more.");
      const then = was.get(`${thread}/${version}`);
      if (then) {
        v.timelines = structuredClone(then.timelines);
        captions.restore(thread, then.words);
      }
      v.versions.unshift({
        id: `v${v.versions.length + 1}`,
        at: Date.now(),
        title: `Went back to “${to.title}”`,
        changes: [{ text: `The video is back to how it was at “${to.title}”.` }],
      });
      v.canKeep = true;
      delete v.current;
      for (const x of v.outputs) x.stale = true;
    },
  };
}
