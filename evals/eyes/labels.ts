/**
 * What the clips really look like, before anything's planted in them: sheets
 * for judges who see nothing else, and which of their answers count.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { CACHE, fetched, videos, WHERE } from "../blind/index.ts";
import { draw, GAP, OVER } from "./draw.ts";
import { cutsInside, whole } from "./still.ts";

export const LABELS = ["neutral", "coloured", "mixed", "unsure"] as const;
export type Label = (typeof LABELS)[number];
/** A judge's answers: a label for each picture's number, and for each pair of one video's whether it's one place in one light. */
export type Answers = { pictures: Record<string, Label>; pairs: Record<string, boolean> };
/** A video's clips that every judge calls the same, and whether they all call them one place. */
export type Agreed = { video: string; clips: { id: string; label: Label }[]; same: boolean };

export const clipFile = (id: string) => join(CACHE, "eyes", `${id}.mkv`);
const [W, H, EACH] = [512, 288, 9];

/** Only what every judge says alike counts; `key` has the clip each number is, both of a video's together. */
export function agreed(key: Record<string, string>, judges: Answers[]): Agreed[] {
  const out = new Map<string, Agreed>();
  for (const [n, id] of Object.entries(key)) {
    const [video = ""] = id.split("-");
    const said = judges.map((j) => j.pictures[n]);
    const wrong = said.find((s) => s !== undefined && !LABELS.includes(s));
    if (wrong) throw new Error(`Picture ${n}: "${wrong}" is none of ${LABELS.join(", ")}.`);
    const v = out.get(video) ?? { video, clips: [], same: false };
    out.set(video, v);
    if (said[0] && said.every((s) => s === said[0])) v.clips.push({ id, label: said[0] });
    const pair = `${n}-${Number(n) + 1}`;
    if (key[Number(n) + 1]?.startsWith(`${video}-`))
      v.same = judges.length > 0 && judges.every((j) => j.pairs[pair] === true);
  }
  return [...out.values()];
}

/** Reads judges' files; the key to their numbers is in `key/` beside them. */
export async function readLabels(files: string[]): Promise<Agreed[]> {
  const key = await Bun.file(join(dirname(files[0] as string), "key", "key.json")).json();
  return agreed(key, await Promise.all(files.map((f) => Bun.file(f).json())));
}

/** Fetches the clips `clips.txt` lists of `test`'s videos (a stretch each, two where both may be one place) and draws them in `folder`, nine to a sheet, with the judges' brief. */
export async function labelSheets(folder: string, test: string) {
  mkdirSync(join(CACHE, "eyes"), { recursive: true });
  mkdirSync(join(folder, "key"), { recursive: true });
  const ids: string[] = [];
  const all = new Map((await videos(test)).map((v) => [v.id, v]));
  const listed = await Bun.file(join(import.meta.dir, "clips.txt")).text();
  for (const id of listed.split(/\s+/).filter(Boolean)) {
    const [video = "", k = ""] = id.split("-");
    const v = all.get(video);
    if (!v) continue;
    const file = await fetched(v, WHERE[Number(k)] as number, clipFile(id));
    if (!file) console.error(`${id}: left out, Commons hasn't got it`);
    else if (await cutsInside(file)) console.error(`${id}: left out, it cuts to another picture`);
    else ids.push(id);
  }
  const sheets: string[] = [];
  for (let k = 0; k < ids.length; k += EACH) {
    const some = ids.slice(k, k + EACH);
    const cells = await Promise.all(
      some.map(async (id, i) => ({
        ...{ name: String(k + i + 1), rgb: await whole(clipFile(id), W, H), w: W, h: H },
        ...{ x: GAP + (i % 3) * (W + GAP), y: OVER + Math.floor(i / 3) * (H + OVER) },
      })),
    );
    const file = join(folder, `sheet-${String(sheets.length + 1).padStart(2, "0")}.jpg`);
    await draw(cells, file);
    sheets.push(file);
  }
  const key = Object.fromEntries(ids.map((id, i) => [i + 1, id]));
  await Bun.write(join(folder, "key", "key.json"), JSON.stringify(key));
  const pairs = ids.flatMap((id, i) =>
    ids[i + 1]?.split("-")[0] === id.split("-")[0] ? [`${i + 1}-${i + 2}`] : [],
  );
  const brief = await Bun.file(join(import.meta.dir, "label.md")).text();
  const text = brief
    .replace("{sheets}", sheets.map((s) => `- ${s}`).join("\n"))
    .replaceAll("{last}", String(ids.length))
    .replace("{pairs}", pairs.join(", "))
    .replace("{folder}", folder);
  await Bun.write(join(folder, "label.md"), text);
  console.log(
    `${ids.length} clips on ${sheets.length} sheets. Give ${join(folder, "label.md")} to two judges.`,
  );
}
