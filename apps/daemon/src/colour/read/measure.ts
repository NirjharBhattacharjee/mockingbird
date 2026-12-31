/** `color_read` with `things`: what each reads in the camera's picture and as the video has it now, and what they say across clips. */
import { join } from "node:path";
import { BURNT, NEAR_WHITE } from "@mockingbird/grade/film-read";
import { unrolled } from "@mockingbird/grade/pixel";
import { inBatches } from "../../render/batch.ts";
import type { Progress } from "../grade.ts";
import { cameraOnly, NO_CAST, type Picture, pictureOf } from "./picture.ts";
import {
  faceWords,
  inFolder,
  leftWords,
  readingOf,
  type Show,
  type Shown,
  unsaidLog,
  unseen,
} from "./project.ts";
import { lightWords } from "./show.ts";
import { type Box, saveCrops } from "./strip.ts";
import {
  against,
  alike,
  apart,
  castAt,
  differs,
  hexOf,
  middleOf,
  pale,
  rgbOf,
  type Spot,
  spotIn,
  squareAt,
  type Thing,
} from "./things.ts";

const HOW =
  "A cast is how far off neutral a thing reads (off its own colour, for one given as hex), in stops as `cast` takes them, {} for not at all. camera: through the clip's `input` alone, with the colour a camera's curve hides near white put back. now: as its still shows it, when something has changed its colour since. Between clips it's the camera's difference, and now's too if that isn't the same. together: neutral things that read alike, the most first. What a camera did is on them all, so one apart has a tint of its own or stands in another light. uneven: both light and dark in the square, so its luma is rough and its cast isn't. most: 79 clips no one graded; half read within 0.4 stops of their middle.";

/** `shown` is the camera's picture as it is, and `camera` has what its curve hid put back. `now` is `shown` itself when nothing colours the clip. */
type Measured = { thing: Thing; shot: Shown; still: Picture; box: Box } & Record<
  "camera" | "shown" | "now",
  Spot
>;

const neutral = ({ is }: Thing) => is === "white" || is === "grey";
/** Whether what it's said to be tells what light it's in. */
const shows = (t: Thing) => neutral(t) || (!!t.is && pale(rgbOf(t.is)));

/** One picture's reading of a thing, in words. */
function reads({ thing, shot, camera }: Measured, s: Spot): string {
  const { is } = thing;
  if (!is) return hexOf(s.rgb);
  const luma = 0.2126 * s.rgb[0] + 0.7152 * s.rgb[1] + 0.0722 * s.rgb[2];
  const off = s === camera ? unrolled(shot.shot.base.input) : undefined;
  const cast = shows(thing) ? JSON.stringify(castAt(s, is, off)) : "";
  if (neutral(thing)) return `${cast} luma ${luma.toFixed(2)}`;
  // A pale one's cast has said what its hue does.
  const how = differs(s.rgb, rgbOf(is), !cast);
  return `${cast ? `${cast} ` : ""}ΔE2000 ${apart(s.rgb, rgbOf(is))}${how && ` (${how})`}`;
}

/** Why what's read in the camera's picture can't be trusted, or not all of it: stops read off log aren't stops of light. */
function cameraDoubts({ thing, shot, camera }: Measured): string[] {
  const top = Math.max(...camera.rgb);
  // What a log input is shown through is the engine's own, and comes out exactly.
  const near = shows(thing) && shot.shot.base.input === "rec709" && top < BURNT;
  const log = shot.shot.kind.kind === "log" && unsaidLog(shot.shot);
  return [
    ...camera.doubts,
    near && top >= NO_CAST ? "too near white to say how big a cast is, or that there's none" : "",
    near && top >= NEAR_WHITE && top < NO_CAST
      ? "near white: worked back, and can be a third off"
      : "",
    log || "",
  ].filter(Boolean);
}
/** The same of both its readings. What's wrong in the camera's picture is wrong now too, whatever a grade did to it. */
function doubtsOf(m: Measured): string[] {
  const now = m.now.doubts.filter((d) => !m.camera.doubts.includes(d)).map((d) => `${d} now`);
  return [...cameraDoubts(m), ...now];
}

function lineOf(m: Measured, i: number): string {
  const { thing, camera, now } = m;
  const at = thing.at === undefined || m.shot.shot.photo ? "" : `, ${thing.at} s`;
  const is = thing.is ? `, ${thing.is}` : "";
  const doubts = doubtsOf(m);
  const moved = thing.is ? "" : `, ΔE2000 ${apart(camera.rgb, now.rgb)} apart`;
  const read = `camera ${reads(m, camera)}${now === m.shown ? "" : `; now ${reads(m, now)}${moved}`}`;
  const uneven = camera.uneven || now.uneven ? ", uneven" : "";
  return `${i + 1} ${thing.name}${is} (${thing.clip} at ${thing.x} ${thing.y}${at}): ${read}${uneven}${
    doubts.length ? `. doubt: ${doubts.join("; ")}` : ""
  }`;
}

/** The same name in two clips or more: each clip's against the first's, a line a name. */
function pairs(all: Measured[]): string[] {
  const names = new Map<string, Measured[]>();
  for (const m of all) {
    const k = m.thing.name.trim().toLowerCase();
    const had = names.get(k) ?? [];
    if (!had.some((x) => x.shot.id === m.shot.id)) names.set(k, [...had, m]);
  }
  const id = (m: Measured) => {
    const uneven = m.camera.uneven || m.now.uneven ? " (uneven)" : "";
    return `${m.shot.id}${doubtsOf(m).length ? " (doubt)" : uneven}`;
  };
  return [...names.values()].flatMap(([a, ...rest]) => {
    if (!a || !rest.length) return [];
    const each = rest.map((b) => {
      const camera = against(a.camera, b.camera);
      // Both changed alike, by whatever's on them, are as far apart as they were.
      const both = (["warm", "green", "light"] as const).every(
        (k) => Math.abs(b.now[k] - a.now[k] - (b.shown[k] - a.shown[k])) < 0.03,
      );
      return `${id(b)} ${both ? camera : `camera ${camera}, now ${against(a.now, b.now)}`}`;
    });
    return [`${a.thing.name}, against ${id(a)}: ${each.join("; ")}`];
  });
}

/** What a clip's neutral things say together, and what else there is to know of its picture. */
function clipWords(shot: Shown, all: Measured[], note?: string): string[] {
  // It's the camera's picture they speak of: one a grade has burnt since still counts.
  const sure = all.filter((m) => m.shot === shot && neutral(m.thing) && !cameraDoubts(m).length);
  const said: string[] = [];
  if (sure.length > 1) {
    const groups = alike(sure.map(({ camera, thing }) => ({ ...camera, name: thing.name })));
    const names = (some: { name: string }[]) => some.map((t) => t.name).join(", ");
    const some = groups.filter((g) => g.length > 1);
    const alone = names(groups.filter((g) => g.length === 1).flat());
    const told = some.map((g) => `${names(g)} together ${JSON.stringify(middleOf(g))}`).join("; ");
    said.push(
      told
        ? `camera: ${told}${alone && `; ${alone} apart`}`
        : `camera: ${alone}: no two read alike`,
    );
  }
  // Only flat, it may be fog as well as log: said once, and nothing is held back for it.
  if (shot.shot.kind.kind !== "log") said.push(unsaidLog(shot.shot) ?? "");
  said.push(note ?? "");
  const words = said.filter(Boolean).join("; ");
  return words ? [`${shot.id}: ${words}`] : [];
}

/** The other witness, beside the things and never mixed with them. */
const engineWords = (shots: Shown[]) =>
  `the engine's own reading, camera: ${shots.map((s) => `${s.id} ${lightWords(s.shot)}`).join("; ")}`;

export async function measure(
  file: string,
  things: Thing[],
  put: Show,
  progress?: Progress,
): Promise<string> {
  const ids = [...new Set(things.map((t) => t.clip))];
  let total = 0;
  const { project, shots, left } = await readingOf(file, ids, (done, of, what) => {
    total = of;
    progress?.(done, 2 * of, what);
  });
  for (const [i, t] of things.entries()) {
    const shot = shots.find((s) => s.id === t.clip)?.shot;
    const why = left[t.clip] ?? "it can't be read";
    if (!shot)
      throw new Error(`things[${i}] is in ${t.clip}, which has no picture to measure: ${why}.`);
    if (t.at === undefined || shot.photo) continue;
    const [from, to] = [shot.from ?? 0, shot.to ?? Infinity];
    if (t.at < from || t.at > to)
      throw new Error(
        `things[${i}].at is ${t.at}, and ${t.clip} shows ${from} to ${to} s of its file.`,
      );
  }

  const out: Measured[] = [];
  let done = total;
  await inBatches(shots, 2, async (shot) => {
    const mine = things.filter((t) => t.clip === shot.id);
    // A still says its moment to the millisecond, and that moment is its own.
    const when = ({ at }: Thing) =>
      at === undefined || shot.shot.photo || Math.abs(at - shot.shot.at) < 0.001 ? undefined : at;
    const bare = cameraOnly(shot);
    const plain = JSON.stringify(shot.effects) === JSON.stringify(bare);
    const off = unrolled(shot.shot.base.input);
    for (const at of new Set(mine.map(when))) {
      const camera = await pictureOf(shot, bare, at);
      const still = plain ? camera : await pictureOf(shot, shot.effects, at);
      for (const thing of mine.filter((t) => when(t) === at)) {
        const box = squareAt(still, thing);
        const shown = spotIn(camera, box, shows(thing));
        out[things.indexOf(thing)] = {
          ...{ thing, shot, still, box, shown },
          camera: spotIn(camera, box, shows(thing), off),
          now: plain ? shown : spotIn(still, box, shows(thing)),
        };
      }
    }
    progress?.(++done, 2 * total, `Measured ${shot.id}`);
  });

  return inFolder(async (folder) => {
    const crops = join(folder, "things.jpg");
    await saveCrops(out, crops);
    const each = out.map(({ thing }, i) => `${i + 1} ${thing.name} in ${thing.clip}`).join(", ");
    const ok = put(
      crops,
      `What was measured: ${each}. Each is the square, in what's round it, as the video stands`,
    );
    return [
      ...out.map(lineOf),
      ...pairs(out),
      ...shots.flatMap((s) => clipWords(s, out, unseen(project, s.id))),
      engineWords(shots),
      ...leftWords(left),
      `the squares measured, by number${ok ? ", in this reply" : ", too big for this reply"}: ${crops}`,
      ...(await faceWords()),
      HOW,
    ].join("\n");
  });
}
