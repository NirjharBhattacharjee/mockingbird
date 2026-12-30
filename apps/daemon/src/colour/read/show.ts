/** `color_read` with nothing to measure: the cut on a strip, a large still of each picture in it, and a line of facts a shot. */
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { saidOf } from "@mockingbird/grade/film";
import { callSignal } from "@mockingbird/motion/children";
import { stamp } from "@mockingbird/timeline";
import type { Effect } from "../../effects/catalog.ts";
import { MANY } from "../../inspect/samples.ts";
import { inBatches } from "../../render/batch.ts";
import { byHand, colours, distinct } from "../footage.ts";
import type { Progress } from "../grade.ts";
import { noteLines } from "../notes/notes.ts";
import { skinWords, stopsWords } from "../report.ts";
import type { Seen } from "../see.ts";
import { fileNow, keep } from "./kept.ts";
import {
  cameraOnly,
  castOf,
  type Facts,
  factsOf,
  lightOfCamera,
  pictureOf,
  saveJpeg,
  stopsOfCamera,
} from "./picture.ts";
import {
  faceWords,
  inFolder,
  leftWords,
  nameOf,
  type Reading,
  readingOf,
  type Show,
  type Shown,
  unsaidLog,
  unseen,
} from "./project.ts";
import { wordsHeard } from "./said.ts";
import { Sheet, sheetsOf } from "./strip.ts";
import { tagsOf } from "./tags.ts";

const HOW =
  "light: off neutral in the camera's picture, in stops, in the form `cast` takes; sure is 0 to 1. darker or lighter than most: that picture's middle and light tones against 79 clips no one graded, in the stops `exposure` takes. Half of those read within 0.4 of their middle; further off were nights, dark walls, bright skies and screens. The rest is of the picture shown. luma: 5th, 50th and 95th percentiles. face: hue, chroma, luma; skin: the same off skin's colour, no face found. burnt: a channel at 0.985 or more; black: luma 0.02 or less.";

/** Pictures drawn before, and what they measured, by all they were drawn from: the same one asked for again isn't decoded again. */
const drew = new Map<string, { facts: Facts; still?: string }>();
const strips = new Map<string, string>();
/** Nothing for one through a LUT, whose file can change under its name. */
function keyOf({ shot, crop }: Shown, effects: Effect[]): string | undefined {
  const file = fileNow(shot.path);
  if (!file || effects.some((e) => e.file || e.lut)) return;
  // With the face model back, a picture that had none found in it is measured again.
  const faces = shot.px.faces.length;
  return JSON.stringify([...file, shot.at, shot.from, crop, shot.base.input, effects, faces]);
}
const there = (file?: string) => (file !== undefined && existsSync(file) ? file : undefined);

type Drawn = {
  facts: Map<string, Facts>;
  strips: { file: string; from: number; to: number }[];
  stills: { file: string; same: Shown[] }[];
};

/** Draws what's asked for in `dir`: each shot once, for the strip, its still and its facts together. */
async function draw(
  { shots, left }: Reading,
  { camera, strip }: { camera: boolean; strip: boolean },
  dir: string,
  tick: (id: string) => void,
): Promise<Drawn> {
  const looks = shots.map((s) => (camera ? cameraOnly(s) : s.effects));
  // One moment graded or framed two ways is two pictures: on a plain wall `distinct` can't tell a
  // punch-in, and a place given off the one still isn't that place in the other.
  const alike = Map.groupBy(shots, ({ crop }, i) => JSON.stringify([looks[i], crop]));
  const order = (id?: string) => shots.findIndex((s) => s.id === id);
  const groups = strip
    ? [...alike.values()]
        .flatMap((some) => distinct(some.map((s) => s.shot)))
        .map((g) => g.map((x) => x.id))
        .sort(([a], [b]) => order(a) - order(b))
    : shots.map((s) => [s.id]);
  const first = new Set(groups.map(([id]) => id));
  const out: Drawn = { facts: new Map(), strips: [], stills: [] };
  const keys = shots.map((s, i) => keyOf(s, looks[i] as Effect[]));
  const counts = strip ? sheetsOf(shots.length) : [shots.length];
  let k = 0;
  for (const [sheet, count] of counts.entries()) {
    const start = k;
    k += count;
    const some = shots.slice(start, k);
    const whole = keys.slice(start, k);
    const key = whole.every(Boolean)
      ? JSON.stringify([whole, some.map((s) => s.n), counts.length])
      : undefined;
    const had = key && there(strips.get(key));
    const sizes = some.map(({ crop, shot }) => (crop?.size ?? shot.size).split("x").map(Number));
    const on =
      strip && !had
        ? new Sheet(
            sizes as [number, number][],
            some.map((s) => s.n),
          )
        : undefined;
    let complete = true;
    await inBatches(some, 4, async (s, i) => {
      const own = whole[i];
      const file = first.has(s.id) ? join(dir, `still-${s.n}.jpg`) : undefined;
      const before = own ? drew.get(own) : undefined;
      const still = there(before?.still);
      try {
        if (before && !on && (!file || still)) {
          if (file && still) copyFileSync(still, file);
          out.facts.set(s.id, before.facts);
          if (own) keep(drew, own, { ...before, still: file ?? still });
          return;
        }
        const p = await pictureOf(s, looks[start + i] as Effect[]);
        on?.put(i, p);
        if (file) await saveJpeg(p, file, 3);
        const facts = before?.facts ?? factsOf(p, s.shot);
        out.facts.set(s.id, facts);
        if (own) keep(drew, own, { facts, still: file ?? still });
      } catch (error) {
        callSignal()?.throwIfAborted();
        complete = false;
        left[s.id] = (error as Error).message;
      } finally {
        tick(s.id);
      }
    });
    if (!strip) continue;
    const file = join(dir, `strip-${sheet + 1}.jpg`);
    if (had) copyFileSync(had, file);
    else await on?.save(file, counts.length);
    if (key && complete) keep(strips, key, file);
    out.strips.push({ file, from: some[0]?.n as number, to: some.at(-1)?.n as number });
  }
  for (const ids of groups) {
    const same = ids.flatMap((id) => shots.filter((s) => s.id === id && out.facts.has(id)));
    const [one] = same;
    // The first of them is the one that was drawn.
    if (one && one.id === ids[0]) out.stills.push({ file: join(dir, `still-${one.n}.jpg`), same });
  }
  return out;
}

/** The film a clip was graded for and what was said of its light, off the mark; or that somebody made its look. */
function gradeWords({ shot: { base } }: Shown, effects: Effect[]): string {
  const said = saidOf(base);
  if (!said || effects.some((e) => e.name !== "grade" && colours(e)))
    return byHand(effects) ? "graded by hand" : "not graded";
  const { film, strength, light } = said;
  const lit =
    typeof light === "string"
      ? `, light "${light}"`
      : light && "white" in light
        ? ", off a `white` point"
        : "";
  // Marks from before they had a sum of the settings can't say.
  const since = byHand(effects) && base.fitted.split(" ").length > 3 ? ", changed since" : "";
  return `graded ${film}${strength === 1 ? "" : ` at ${strength}`}${lit}${since}`;
}

const near = (v: number, d = 2) => String(Number(v.toFixed(d)));

/** The clip's own settings the grade is built on: its cast, if `cast` put it there, or its temperature and tint. */
function cameraWords({ base }: Seen): string[] {
  const light = saidOf(base)?.light;
  const cast = typeof light === "object" && "cast" in light ? (light.cast as Rest) : undefined;
  const { exposure, temperature, tint, input } = base;
  return [
    exposure && `exposure ${near(exposure)}`,
    // What temperature and tint couldn't hold is in the mark.
    cast &&
      `cast ${JSON.stringify(castOf({ warm: cast.warm - temperature / 100, green: cast.green + tint / 200 }))}`,
    !cast && temperature && `temperature ${near(temperature)}`,
    !cast && tint && `tint ${near(tint)}`,
    input !== "rec709" && `input ${input}`,
  ].filter((v): v is string => !!v);
}
type Rest = { warm: number; green: number };

/** The engine's reading of a shot's light, its colour and then how much of it, which log can't say for sure until it's through its `input`. */
export function lightWords(shot: Seen): string {
  const light = lightOfCamera(shot);
  const colour =
    light.sure < 0.2
      ? "light: nothing bright and plain to read it off"
      : `light ${JSON.stringify(castOf(light))} sure ${near(light.sure)}`;
  // A clip that's only too dark can read as log: its number is said, for Rec.709 alone.
  const unsure = shot.kind.kind === "log" && unsaidLog(shot) ? "if it isn't log, " : "";
  return `${colour}, ${unsure}${stopsWords(stopsOfCamera(shot))}`;
}

function cutWords({ cuts }: Seen): string | undefined {
  if (!cuts.length) return;
  const more =
    cuts.length > 4 ? ` and ${cuts.length < MANY ? "" : "at least "}${cuts.length - 4} more` : "";
  return `cuts to another picture at ${cuts
    .slice(0, 4)
    .map((c) => near(c))
    .join(", ")}${more} s of its file`;
}

function toneWords({ q, skin, burnt, black }: Facts): string[] {
  const share = (v: number, what: string) => v > 0.01 && `${what} ${Math.round(100 * v)}%`;
  return [
    `luma ${[1, 3, 5].map((i) => (q[i] as number).toFixed(2)).join(" ")}`,
    skin && `${skin.face ? "face" : "skin"} ${skinWords(skin)}`,
    share(burnt, "burnt"),
    share(black, "black"),
  ].filter((v): v is string => !!v);
}

const listed = (same: Shown[]) => same.map((s) => `${s.n} (${s.id})`).join(", ");

export async function show(
  file: string,
  { clips, camera }: { clips?: string[]; camera: boolean },
  put: Show,
  progress?: Progress,
): Promise<string> {
  let total = 0;
  const r = await readingOf(file, clips, (done, of, what) => {
    total = of;
    progress?.(done, 2 * of, what);
  });
  const { project, dir, shots, left } = r;
  const mood = project.look?.mood?.replace(/\s+/g, " ").trim().slice(0, 300);
  const top = [...(mood ? [`mood: ${mood}`] : []), ...(clips ? [] : noteLines())];
  if (!shots.length) return [...top, ...leftWords(left)].join("\n");

  return inFolder(async (folder) => {
    let done = total;
    const strip = !clips;
    const drawing = await draw(r, { camera, strip }, folder, (id) =>
      progress?.(++done, 2 * total, `Drew ${id}`),
    );
    const paths = [...new Set(shots.map((s) => s.shot.path))];
    const tags: string[] = [];
    await inBatches(paths, 8, async (path, i) => {
      tags[i] = await tagsOf(path, !!shots.find((s) => s.shot.path === path)?.shot.photo);
    });
    const said = wordsHeard(project, dir);
    const lines: string[] = [];
    for (const s of shots) {
      const facts = drawing.facts.get(s.id);
      if (!facts) continue;
      const { shot } = s;
      const own = [...project.clips, ...project.inserts].find((c) => c.id === s.id)?.effects ?? [];
      const clip = project.clips.find((c) => c.id === s.id);
      const words = clip && (await said(shot.path, clip));
      const parts = [
        gradeWords(s, own as Effect[]),
        ...cameraWords(shot),
        unsaidLog(shot),
        shot.drawn && "reads as a drawing, a slide or a screen",
        cutWords(shot),
        lightWords(shot),
        ...toneWords(facts),
        !camera && unseen(project, s.id),
        words && `said: "${words}"`,
      ].filter(Boolean);
      const key = `F${paths.indexOf(shot.path) + 1}`;
      lines.push(`${s.n} ${s.id} ${stamp(s.from)}-${stamp(s.to)} ${key}: ${parts.join("; ")}`);
    }

    const as = camera ? "as the camera made it" : "as the video stands";
    const [shown, not]: [string[], string[]] = [[], []];
    // A label is only in a reply with its picture, so one left out has its moment said here.
    const inReply = (f: string, label: string, of = "", moment = "") => {
      const ok = put(f, `${label}, ${as}`);
      const what = of && ` (${of}${ok ? "" : moment})`;
      (ok ? shown : not).push(`${f.slice(folder.length + 1)}${what}`);
      return ok;
    };
    for (const { file, from, to } of drawing.strips)
      inReply(file, `The cut's shots ${from} to ${to} in order, each with its number`);
    const missing: string[] = [];
    for (const { file, same } of drawing.stills) {
      const [one] = same as [Shown];
      const alike = same.length > 1 ? `, the same picture in ${listed(same.slice(1))}` : "";
      const moment = one.shot.photo ? "" : ` at ${near(one.shot.at, 3)} s`;
      const label = `Still of shot ${one.n}, clip ${one.id}${moment && `${moment} of its file`}${alike}: x and y are 0 to 1 across and down it`;
      const ids = same.map((s) => s.id).join(" ");
      if (!inReply(file, label, ids, moment)) missing.push(one.id);
    }
    const more = missing.length && strip ? "; `clips` with their ids puts them in a reply" : "";
    return [
      ...top,
      ...paths.map((p, i) => `F${i + 1} ${nameOf(p)}${tags[i] ? `: ${tags[i]}` : ""}`),
      ...lines,
      ...leftWords(left),
      `pictures in ${folder}`,
      ...(shown.length ? [`in this reply: ${shown.join(", ")}`] : []),
      ...(not.length ? [`too big together for this reply: ${not.join(", ")}${more}`] : []),
      ...(await faceWords()),
      HOW,
    ].join("\n");
  });
}
