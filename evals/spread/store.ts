/** What a run has done so far, in its `--out` folder, so it can stop and go on. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { read, save } from "../shots/store.ts";
import { JUDGES } from "./briefs.ts";

/** What has to stay the same for the numbers to compare. */
export type Settings = { base: string; head: string; model: string; effort: string; sdk: string };
export type Drawn = { clip: boolean; why?: string; minutes: number; costUsd?: number };
export type Judging = {
  judge: string;
  /** The runs it saw, as `version/brief-n`. */
  clips: string[];
  /** Openings with the same number are the same idea. */
  ideas: Record<string, number>;
  scores: Record<string, number[]>;
  costUsd?: number;
};

const saveJson = (file: string, value: unknown) =>
  save(file, `${JSON.stringify(value, null, 2)}\n`);

export const store = (out: string) => {
  const judgedFile = (brief: string, n: number) => join(out, "judged", `${brief}-${n + 1}.json`);
  return {
    out,
    /** `id` is `version/brief-n`. */
    clip: (id: string) => join(out, `${id}.mp4`),
    drawn: (id: string) => read<Drawn>(join(out, `${id}.json`)),
    /** The brief's judgings go: they didn't see this one. */
    saveDrawn: (id: string, brief: string, d: Drawn) => {
      for (const n of JUDGES.keys()) rmSync(judgedFile(brief, n), { force: true });
      saveJson(join(out, `${id}.json`), d);
    },
    judged: (brief: string, n: number) => read<Judging>(judgedFile(brief, n)),
    saveJudged: (brief: string, n: number, j: Judging) => saveJson(judgedFile(brief, n), j),
    /** Keeps the first run's settings, and refuses one whose numbers couldn't be put beside them. */
    settle(now: Settings) {
      const file = join(out, "settings.json");
      const was = read<Settings>(file);
      if (!was) return saveJson(file, now);
      for (const key of ["base", "head", "model", "effort", "sdk"] as const) {
        if (was[key] === now[key]) continue;
        throw new Error(
          `${out} was started with ${key} ${was[key]}, and this is ${now[key]}. Use the same, or another --out.`,
        );
      }
    },
  };
};
export type Store = ReturnType<typeof store>;
