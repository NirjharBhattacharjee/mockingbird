import { createHash } from "node:crypto";
import { frameAt } from "./camera.ts";
import { colours } from "./colours.ts";
import { render } from "./cut.ts";
import type { Placed } from "./place.ts";
import { ENGINE } from "./segments.ts";
import { readSources, sourcesOf } from "./sources.ts";
import { stamp, stampFiles } from "./stamp.ts";
import type { Area, Clip, Insert } from "./types.ts";

/** The picture under a page: its `key`, and `make`, which draws it to a file and says how far into that, in seconds, the page starts. */
export type Under = { key: string; make: (out: string) => Promise<number> };

/**
 * What's under a page that draws the footage itself (#978), for `overlays`: the project's `clips`,
 * and the inserts laid before the page, as the render shows them. No sound, captions, texts or
 * adjustment layers, which all go over the page. It's drawn in the project's cached segments, only
 * those the page is over, so nothing is baked: the clips stay as they are in the project.
 */
// ponytail: a clip that can't be cut in pieces (a speed, a move, a mask) is drawn whole for a page over a second of it. Cut it to the page's stretch if that's slow on long ones.
export function beneath(
  file: string,
  clips: (Clip & Placed)[],
  look: { size: string; fps: number; split?: { top: Area; bottom: Area }; draft: boolean },
) {
  const { fps } = look;
  const first = clips[0]?.path as string;
  const over = (from: number, to: number, x: { from: number; to: number }) =>
    frameAt(x.from, fps) < to && frameAt(x.to, fps) > from;
  return async (page: Insert, laid: Insert[]): Promise<Under | undefined> => {
    const [from, to] = [frameAt(page.from, fps), frameAt(page.to, fps)];
    const inserts = laid.filter((i) => over(from, to, i));
    const { probes } = await readSources(sourcesOf(first, clips));
    // Another clip can change how one is read, a grade on it say.
    const of = (c: Clip) =>
      probes.get(c.path as string) as NonNullable<ReturnType<typeof probes.get>>;
    const { sdr } = colours(clips, inserts, [], of, true);
    // By the frames from the page's first, so a page that only moved with its clip keeps its key.
    const shown = clips.flatMap(({ at, heard: _, sound: __, ...c }, i) =>
      at < to && at + c.frames > from
        ? [
            {
              ...{ ...c, at: at - from, sdr: sdr[i], path: stamp(c.path as string) },
              ...(c.effects && { effects: stampFiles(c.effects) }),
            },
          ]
        : [],
    );
    if (!shown.length) return undefined;
    const under = inserts.map((i) => ({
      ...{ ...i, path: stamp(i.path) },
      ...{ from: frameAt(i.from, fps) - from, to: frameAt(i.to, fps) - from },
      ...(i.effects && { effects: stampFiles(i.effects) }),
    }));
    const key = createHash("sha256")
      .update(JSON.stringify([ENGINE, look, shown, under]))
      .digest("hex")
      .slice(0, 32);
    const make = async (out: string) => {
      let start = 0;
      const began = (frame: number) => {
        start = frame;
      };
      // Placed again there, on the same frames.
      const given = clips.map(({ at: _, frames: __, heard: ___, ...c }) => c);
      const only = { from, to, began };
      const options = { ...look, inserts, out, named: file, cache: true, onFrames: true, only };
      await render(first, given, options);
      return (from - start) / fps;
    };
    return { key, make };
  };
}
