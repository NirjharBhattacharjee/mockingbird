/** What a run has done so far, in its `--out` folder, so it can stop and go on. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROWS, type Row } from "./shots.ts";

/** What has to stay the same for the numbers to compare. */
export type Settings = { engine: string; model: string; effort: string; sdk: string };
export type Drawn = {
  clip: boolean;
  /** Why there's no clip. */
  why?: string;
  minutes: number;
  permissions: number;
  questions: number;
  drewWith: string[];
  costUsd?: number;
  /** Claude's version, and the models it says it used. */
  claude?: string;
  models: string[];
};
export type Judging = {
  judge: string;
  /** Who was behind the letters, with `test` for the test's own clip. */
  rows: string[];
  scores: Record<string, number[]>;
  rank: string[];
  why: Record<string, string>;
  costUsd?: number;
};

export function read<T>(file: string): T | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}
let secret = "";
/** From here on `token` is taken out of everything that's saved or printed: the agent's programs can say it. */
export const hide = (token: string) => {
  secret = token;
};
export const hidden = (text: string) => (secret ? text.replaceAll(secret, "[token]") : text);

/** Whole or not at all: a stop halfway leaves no half-written file that counts as done. */
export function save(file: string, data: string | Uint8Array): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, typeof data === "string" ? hidden(data) : data);
  renameSync(`${file}.part`, file);
}
const saveJson = (file: string, value: unknown) =>
  save(file, `${JSON.stringify(value, null, 2)}\n`);

export const store = (out: string) => {
  const drawnFile = (row: string, shot: string) => join(out, row, `${shot}.json`);
  const judgedFile = (shot: string, n: number) => join(out, "judged", `${shot}-${n + 1}.json`);
  const settingsFile = (row: string) => join(out, row, "settings.json");
  return {
    out,
    clip: (row: string, shot: string) => join(out, row, `${shot}.mp4`),
    picture: (row: string, shot: string) => join(out, "pictures", `${shot}-${row}.jpg`),
    drawn: (row: string, shot: string) => read<Drawn>(drawnFile(row, shot)),
    saveDrawn: (row: string, shot: string, d: Drawn) => saveJson(drawnFile(row, shot), d),
    judged: (shot: string, n: number) => read<Judging>(judgedFile(shot, n)),
    saveJudged: (shot: string, n: number, j: Judging) => saveJson(judgedFile(shot, n), j),
    settings: (row: string) => read<Settings>(settingsFile(row)),
    /** Refuses a run whose numbers couldn't be put beside the ones already there. */
    check(row: Row, now: Settings) {
      for (const other of ROWS) {
        const was = read<Settings>(settingsFile(other));
        if (!was) continue;
        // `before` is another engine on purpose; the two `after` rows are the same one.
        const same = other === row || (other !== "before" && row !== "before");
        for (const key of [
          "model",
          "effort",
          "sdk",
          ...(same ? (["engine"] as const) : []),
        ] as const) {
          if (was[key] === now[key]) continue;
          throw new Error(
            `The ${other} row was drawn with ${key} ${was[key]}, and this is ${now[key]}. Use the same, or another --out.`,
          );
        }
      }
    },
    settle: (row: Row, now: Settings) => saveJson(settingsFile(row), now),
  };
};
export type Store = ReturnType<typeof store>;
