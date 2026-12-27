/**
 * `color_grade` on a project (docs/COLOUR_FILM.md): its footage found, graded
 * scene by scene, saved as one edit, and drawn before and after for whoever
 * asked to judge.
 */
import { dirname, resolve } from "node:path";
import {
  checkGrade,
  correction,
  FINISH_KEYS,
  GRADE_DEFAULTS,
  type Grade,
} from "@mockingbird/grade";
import { FILM_MOODS, type Film, filmOf } from "@mockingbird/grade/film";
import { callSignal } from "@mockingbird/motion/children";
import { framing, lengthOf, load, type Project } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { Effect } from "../effects/catalog.ts";
import type { Mask } from "../effects/masks.ts";
import { even, probe } from "../inspect/probe.ts";
import { editProject } from "../project/edit.ts";
import { editInThread } from "../project/thread.ts";
import { frame } from "../render/camera.ts";
import {
  type Ask,
  effect,
  faceless,
  type Graded,
  gradeAll,
  type Progress,
  seeAll,
} from "./grade.ts";
import { NUMBERS, sceneWords } from "./report.ts";
import { alike, type Seen, type Shot } from "./see.ts";
import { sheets } from "./sheet.ts";
import { isWindow, windowOn } from "./window.ts";

const tints = (e: Effect) => ["grade", "color", "lut"].includes(e.name);
/** Whether `e` colours the whole picture, so a new grade takes its place. A masked one is a window in the picture, and stays. */
const colours = (e: Effect) => tints(e) && !e.mask;
/** Only what colours the picture, for a sheet, with any file it reads found from the project's folder. */
const drawn = (effects: Effect[], dir: string) =>
  effects
    .filter((e) => tints(e) && (e.mask as Mask | undefined)?.shape !== "subject")
    .map((e) => (typeof e.file === "string" ? { ...e, file: resolve(dir, e.file) } : e));
/** What a film grade keeps of a clip's own, the camera's part and the finishing, and its mark. */
const KEPT = new Set<string>([
  ...["name", "fitted", "input", "exposure", "temperature", "tint"],
  ...FINISH_KEYS,
]);
/** The clip's `grade`, whole, or the default when it has none. */
const gradeOf = (effects: Effect[]): Grade => {
  const { name: _, ...now } = effects.find((e) => e.name === "grade" && colours(e)) ?? { name: "" };
  const g = checkGrade(now);
  return g.ok ? g.grade : GRADE_DEFAULTS;
};
/** `effects` as they were before any fit: its own grade back to the camera's part, and its window off. */
const ungraded = (effects: Effect[]) =>
  effects
    .filter((e) => !isWindow(e))
    .map((e) => (colours(e) && filmOf(gradeOf([e])) ? effect(correction(gradeOf([e]))) : e));
/** Whether somebody made a look here, or changed the one a fit made. */
const byHand = (effects: Effect[]) =>
  effects.some(
    (e) =>
      colours(e) &&
      (e.name !== "grade" || (!filmOf(gradeOf([e])) && Object.keys(e).some((k) => !KEPT.has(k)))),
  );

/** What changes when a moment is seen, so a window timed in the source would be somewhere else. */
const RETIMES = ["reverse", "freeze"];

type Item = { id: string; path: string; effects?: Effect[]; moves?: unknown[] };
type Found = { shots: Shot[]; items: Map<string, Item>; left: Record<string, string> };

/** The project's footage: its clips, and the inserts that are pictures of the same world. */
async function footageIn(
  project: Project,
  dir: string,
  named?: string[],
  follow = false,
): Promise<Found> {
  const out: Found = { shots: [], items: new Map(), left: {} };
  const first = project.clips[0];
  if (!first) throw new Error("The project has no clips yet; add some with `edit`.");
  const size =
    project.size ??
    (await probe(resolve(dir, first.path), { grid: false }).then(
      (i) => i.size,
      () => "16x9",
    ));
  const [W = 16, H = 9] = size.split("x").map(Number);
  const known = [...project.clips, ...project.inserts].map((c) => c.id);
  const unknown = named?.filter((id) => !known.includes(id)) ?? [];
  if (unknown.length)
    throw new Error(`No clip ${unknown.join(", ")} in the project; it has ${known.join(", ")}.`);
  for (const { id, effects } of project.adjust ?? [])
    if (effects.some(colours) && !named)
      out.left[id] =
        "an adjustment layer that colours what's under it, so it's on top of these grades";
  const add = (c: Item, [from, to]: [number, number], crop: Shot["crop"]) => {
    const { id, effects = [] } = c;
    if (named && !named.includes(id)) return;
    const retimed = effects.find((e) => RETIMES.includes(e.name));
    const why = /\.html?$/i.test(c.path)
      ? "a motion page: its colours are its design"
      : effects.some((e) => e.name === "chromakey")
        ? "it's keyed over the cut, and a grade would fill the hole back in"
        : !named && byHand(effects)
          ? "it has a grade of its own; name it in `clips` to replace it"
          : undefined;
    if (why) {
      out.left[id] = why;
      return;
    }
    out.items.set(id, c);
    out.shots.push({
      ...{ id, path: resolve(dir, c.path), from, to },
      ...{ base: gradeOf(effects), crop, follow, split: !!project.split },
      loose: c.moves?.length ? "camera moves" : retimed && `a \`${retimed.name}\` effect`,
    });
  };
  /** The part of a picture shown in a `w`x`h` hole, small. */
  const shown = (w: number, h: number, at?: Partial<ReturnType<typeof framing>>) => {
    const k = 640 / Math.max(w, h);
    const small = `${even(w * k)}x${even(h * k)}`;
    return { filter: frame({ from: 0, to: 1, ...at }, small).slice(1), size: small };
  };
  // A split shows two parts of the whole picture.
  for (const c of project.clips)
    add(
      c,
      [c.from, c.to],
      project.split || c.fit ? undefined : shown(W, H, framing(c, lengthOf(c) / 2)),
    );
  for (const i of project.inserts) {
    if (i.blend && i.blend !== "normal" && !named) {
      out.left[i.id] = "it's blended over the cut";
      continue;
    }
    const from = i.trimmed ?? 0;
    add(i, [from, from + i.to - i.from], shown(W * (i.box?.w ?? 1), H * (i.box?.h ?? 1)));
  }
  return out;
}

/** Shots that show the same thing drawn once: the first of each, and who else looks like it. */
function distinct(shots: Seen[]): Seen[][] {
  const out: Seen[][] = [];
  for (const s of shots) {
    const same = out.find(([a]) => a && alike(a, s));
    if (same) same.push(s);
    else out.push([s]);
  }
  return out;
}

/** What the tool was asked for: `film` may be a sheet of them all, and `relight` a window on the faces. */
export type Order = Omit<Ask, "film"> & { film?: Film | "all"; relight?: number };

/** Every film on each shot, side by side, for the agent and the user to choose from. */
async function everyFilm(seen: Seen[], how: Omit<Ask, "film">, before: (id: string) => Effect[]) {
  const rows = distinct(seen).map(([s]) => ({ shot: s as Seen, looks: [before((s as Seen).id)] }));
  for (const film of FILM_MOODS)
    for (const { grade, id } of (await gradeAll(seen, { ...how, film })).flatMap((s) => s.shots))
      rows.find((r) => r.shot.id === id)?.looks.push([effect(grade)]);
  return {
    sheets: await sheets(rows),
    columns: ["before", ...FILM_MOODS],
    rows: Object.fromEntries(rows.map((r, i) => [i + 1, r.shot.id])),
    ...(await faceless()),
  };
}

/** Whether `relight` is all that's asked, so the grade a clip has stays as it is. */
const onlyLight = ({ relight, ...how }: Order) =>
  relight !== undefined && Object.values(how).every((v) => v === undefined);

/** A shot's window of light, as an effect and in words. */
function lit(shot: Graded, stops: number): { effect?: Effect; said: string } {
  if (!stops) return { said: "window taken off" };
  if (shot.loose) return { said: `no window: the clip has ${shot.loose}, and it would drift off` };
  const w = windowOn(shot, shot.grade, stops);
  if (!w) return { said: "no face found in most of it, so no window" };
  const faces = `faces' luma ${w.was.toFixed(2)}`;
  if (w.is < w.was + 0.02) return { said: `${faces}: they're lit already, so no window` };
  const said = `${faces} > ${w.is.toFixed(2)}${w.follows ? ", the window follows them" : ""}`;
  return { effect: w.effect, said };
}

/** `color_grade` on one file's stretch: the grade as an effect, with nothing saved. */
export async function gradeFile(
  clip: { path: string; from?: number; to?: number },
  base: Grade,
  { relight, ...order }: Order,
) {
  const { film, ...how } = order;
  const seen = await seeAll([{ id: "clip", ...clip, base, follow: !!relight }], (_, why) => {
    throw new Error(`${clip.path}: ${why}`);
  });
  const before = [effect(base)];
  if (film === "all") return everyFilm(seen, how, () => before);
  const [scene] = onlyLight({ relight, ...order }) ? [] : await gradeAll(seen, { ...how, film });
  const shot = scene?.shots[0] ?? { ...(seen[0] as Seen), grade: base };
  const light = relight ? lit(shot, relight) : undefined;
  const after = [effect(shot.grade), ...(light?.effect ? [light.effect] : [])];
  return {
    effect: after[0],
    ...(light ? { window: light.effect ?? null, relit: light.said } : {}),
    sheets: await sheets([{ shot, looks: [before, after] }]),
    ...(await faceless()),
    ...(scene ? { film: scene.film, numbers: NUMBERS, ...sceneWords(scene, relight) } : {}),
  };
}

export async function gradeProject(
  file: string,
  { relight, ...order }: Order,
  clips?: string[],
  progress?: Progress,
) {
  editInThread(file);
  const { film, ...how } = order;
  // What's white in one light isn't in another, so a point is only for the clips it's said to be for.
  const named = clips ?? (how.white?.clip === undefined ? undefined : [how.white.clip]);
  if (how.white && !named)
    throw new Error("`white` needs `clips`: the ones in the light it's read off.");
  if (relight !== undefined && !named)
    throw new Error("`relight` needs `clips`: the ones whose people are in shade.");
  if (how.white) how.white = { ...how.white, clip: how.white.clip ?? named?.[0] };
  const { project, created } = load(file);
  if (created) throw new Error(`No project at ${file}; make one with \`edit\`.`);
  const dir = dirname(file);
  const { shots, items, left } = await footageIn(project, dir, named, !!relight);
  const lost = (id: string, why: string) => {
    left[id] = why;
  };
  const seen = (await seeAll(shots, lost, progress)).filter((s) => {
    if (named || !s.drawn) return true;
    left[s.id] = "a screen, a slide or a drawing: its colours are what its maker chose";
    return false;
  });
  const others = () => (Object.keys(left).length ? { left_alone: left } : {});
  if (!seen.length) return { saved: null, ...others() };
  const was = (id: string) => items.get(id)?.effects ?? [];
  if (film === "all") {
    const before = (id: string) => drawn(ungraded(was(id)), dir);
    return { saved: null, ...(await everyFilm(seen, how, before)), ...others() };
  }

  const again = !onlyLight({ relight, ...order });
  const scenes = again ? await gradeAll(seen, { ...how, film }) : [];
  const graded = again
    ? scenes.flatMap((s) => s.shots)
    : seen.map((s): Graded => ({ ...s, grade: s.base }));
  const light = new Map(relight === undefined ? [] : graded.map((s) => [s.id, lit(s, relight)]));
  /** `effects` with a shot's new grade in place of what coloured it, and its new window after that. */
  const next = ({ id, grade }: Graded, effects: Effect[]): Effect[] => {
    let to = effects;
    if (again) {
      // First when nothing coloured it: a grade after a crop fills the hole with black.
      const at = Math.max(0, to.findIndex(colours));
      to = to.filter((e) => !colours(e)).toSpliced(at, 0, effect(grade));
    }
    const l = light.get(id);
    if (!l) return to;
    to = to.filter((e) => !isWindow(e));
    if (!l.effect) return to;
    // The clip's own grade comes first, even one that does nothing yet, or the window is taken for it.
    if (!to.some((e) => e.name === "grade" && !e.mask)) to = [effect(GRADE_DEFAULTS), ...to];
    return to.toSpliced(to.findLastIndex(colours) + 1, 0, l.effect);
  };
  let n = 0;
  const pairs = (again ? scenes.map((s) => s.shots) : [graded]).map((some) =>
    distinct(some).map((same) => ({ n: ++n, same })),
  );
  const which = (i: number) =>
    pairs[i]?.map(({ n, same }) => `${n}: ${same.map((s) => s.id).join(" ")}`).join(", ");
  // Drawn before anything is saved, so a call that fails or is stopped has changed nothing.
  const drew = await sheets(
    pairs.flat().map(({ same }) => {
      const shot = same[0] as Graded;
      const now = was(shot.id);
      const looks = [again ? ungraded(now) : now, next(shot, now)].map((e) => drawn(e, dir));
      return { shot, looks };
    }),
  );
  callSignal()?.throwIfAborted();
  const saved = await saveOver(file, graded, items, next, left);
  if (saved) saveVersion(dir);
  return {
    saved: saved ? file : null,
    sheets: drew,
    ...(await faceless()),
    ...(again ? { numbers: NUMBERS } : { pairs: which(0) }),
    ...(light.size
      ? { relit: Object.fromEntries([...light].map(([id, { said }]) => [id, said])) }
      : {}),
    ...(again
      ? {
          scenes: scenes.map((scene, i) => ({
            ...{ pairs: which(i), film: scene.film },
            ...sceneWords(scene, relight),
          })),
        }
      : {}),
    ...others(),
  };
}

/**
 * Saves the grades as one edit, on the project as it is now: reading takes
 * seconds, and somebody may have cut it, or graded a clip, meanwhile. What
 * they did stays, and `left` says which clips that is.
 */
async function saveOver(
  file: string,
  graded: Graded[],
  items: Map<string, Item>,
  next: (s: Graded, effects: Effect[]) => Effect[],
  left: Record<string, string>,
): Promise<boolean> {
  const { project } = load(file);
  const colour = (c?: Item) => JSON.stringify([c?.path, c?.effects?.filter(tints) ?? []]);
  // A window is timed from where the clip starts in its file.
  const starts = new Map([
    ...project.clips.map((c) => [c.id, c.from] as const),
    ...project.inserts.map((i) => [i.id, i.trimmed ?? 0] as const),
  ]);
  const ops = graded.flatMap((s) => {
    const now: Item | undefined = [...project.clips, ...project.inserts].find((c) => c.id === s.id);
    if (now && colour(now) === colour(items.get(s.id)) && starts.get(s.id) === s.from)
      return [{ op: "set", id: s.id, effects: next(s, now.effects ?? []) }];
    left[s.id] = now
      ? "its colour or its start was changed while this ran, and that was kept: grade it again"
      : "it was taken out while this ran";
    return [];
  });
  if (ops.length) await editProject(file, ops, () => {});
  return ops.length > 0;
}
