import { EFFECTS, type Effect } from "../effects/catalog.ts";
import { checkEffects } from "../effects/filters.ts";
import { requireFile } from "../runtime.ts";
import type { Sound } from "./mix.ts";
import { sourcesOf } from "./sources.ts";
import { BLENDS, type Clip, type Insert } from "./types.ts";

/**
 * `effects` checked, and each LUT they read there. On an insert or an
 * adjustment layer (`picture`), only effects that work on a picture laid
 * over the cut: a sound effect or interpolate there would do nothing (#257).
 */
function checkFx(effects: unknown, what: string, picture = false) {
  for (const [n, e] of checkEffects(effects, what).entries()) {
    if (picture && (EFFECTS[e.name]?.kind !== "video" || e.name === "interpolate")) {
      throw new Error(`${what}[${n}]: ${e.name} works on a clip, not on what's laid over the cut`);
    }
    if (typeof e.file === "string") requireFile(e.file, "LUT");
  }
}

/** Every clip, insert and layer checked before anything is read, and each file they name there. */
export function checkCut(
  path: string,
  clips: Clip[],
  {
    inserts,
    adjust,
    sounds,
  }: {
    inserts: Insert[];
    adjust: { from: number; to: number; effects: Effect[] }[];
    sounds: (Sound & { path: string })[];
  },
) {
  if (!clips.length) throw new Error("No clips: give at least one { from, to } in seconds.");
  for (const [i, c] of clips.entries()) {
    if (!(Number.isFinite(c.from) && Number.isFinite(c.to) && c.from >= 0 && c.to > c.from)) {
      throw new Error(`A clip needs 0 <= from < to, in seconds; got ${JSON.stringify(c)}.`);
    }
    checkFx(c.effects, `clips[${i}].effects`);
  }
  for (const [i, t] of inserts.entries()) {
    if (t.blend !== undefined && !BLENDS.includes(t.blend)) {
      throw new Error(`inserts[${i}].blend must be one of ${BLENDS.join(", ")}; got ${t.blend}`);
    }
    if (t.blend && t.blend !== "normal" && t.box) {
      throw new Error(`inserts[${i}]: a blend mode covers the whole frame, so it can't have a box`);
    }
    checkFx(t.effects, `inserts[${i}].effects`, true);
  }
  for (const [i, a] of adjust.entries()) {
    if (!(a.to > a.from)) throw new Error(`adjust[${i}] needs from < to`);
    if (!a.effects.length) throw new Error(`adjust[${i}] needs effects`);
    checkFx(a.effects, `adjust[${i}].effects`, true);
  }
  const files = sourcesOf(path, clips);
  for (const file of [...files, ...inserts.map((i) => i.path), ...sounds.map((s) => s.path)]) {
    requireFile(file, "File");
  }
}
