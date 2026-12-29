/**
 * `color_grade` on a project (docs/COLOUR_FILM.md): its footage found, graded
 * scene by scene, saved as one edit, and drawn before and after for whoever
 * asked to judge.
 */
import { dirname } from "node:path";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import { FILM_MOODS, type Film, saidOf } from "@mockingbird/grade/film";
import { callSignal } from "@mockingbird/motion/children";
import { load, type Project } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import type { Effect } from "../effects/catalog.ts";
import { editProject } from "../project/edit.ts";
import { editInThread } from "../project/thread.ts";
import { colours, distinct, drawn, footageIn, type Item, tints, ungraded } from "./footage.ts";
import {
  type Ask,
  effect,
  faceless,
  type Graded,
  gradeAll,
  type Progress,
  type Scene,
} from "./grade.ts";
import { seeOnce } from "./read/kept.ts";
import { APART, apartWords, NUMBERS, sceneWords, tonesBefore } from "./report.ts";
import type { Seen, Shot } from "./see.ts";
import { sheets } from "./sheet.ts";
import { isWindow, windowOn } from "./window.ts";

/**
 * What the tool was asked for: `film` may be a sheet of them all, `relight` a
 * window on the faces, and `camera` settings of the clips' own to change first.
 */
export type Order = Omit<Ask, "film"> & {
  film?: Film | "all";
  relight?: number;
  camera?: Partial<Grade>;
};
/** Clips in one room, one light and one camera setting, and how to grade them. */
export type Place = Order & { clips: string[] };

/** A shot with what a call says of its camera in its own settings. It's taken out under the camera's own roll-off, as it went in: as much of one as somebody set, or all of it. */
function told<S extends { base: Grade }>(shot: S, camera: Partial<Grade> = {}): S {
  const base = { ...shot.base, ...camera };
  const light = base.exposure || base.temperature || base.tint;
  const rolloff = light && base.input === "rec709" ? base.rolloff || 1 : 0;
  return { ...shot, base: { ...base, rolloff } };
}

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
type Lit = { effect?: Effect; said: string };
function lit(shot: Graded, stops: number): Lit {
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
  const seen = await seeOnce([{ id: "clip", ...clip, base, follow: !!relight }], (_, why) => {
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
    ...(scene
      ? { film: scene.film, numbers: NUMBERS, ...sceneWords(scene, { relight, alone: true }) }
      : {}),
  };
}

/** Some of a project's shots, graded as one order asks: `scenes` is nothing when it's only for a window of light. */
type Done = { order: Order; scenes?: Scene[]; graded: Graded[]; light: Map<string, Lit> };

async function gradeSome(some: Seen[], order: Order, place: boolean): Promise<Done> {
  const { film, relight, camera, ...how } = order;
  const seen = camera ? some.map((s) => told(s, camera)) : some;
  const scenes = onlyLight(order)
    ? undefined
    : await gradeAll(seen, { ...how, film: film as Film | undefined }, place);
  // What the call says of a camera is its doing too: before it is as the sheet has it.
  if (camera)
    for (const scene of scenes ?? [])
      scene.was = tonesBefore(
        scene.shots.map(({ id }) => some.find((s) => s.id === id) as Seen),
        scene.shots,
      );
  const graded = scenes
    ? scenes.flatMap((s) => s.shots)
    : seen.map((s): Graded => ({ ...s, grade: s.base }));
  const light = new Map(relight === undefined ? [] : graded.map((s) => [s.id, lit(s, relight)]));
  return { order, scenes, graded, light };
}

/** `effects` with a shot's new grade in place of what coloured it, if it has one, and its new window after that. */
function regraded(effects: Effect[], grade?: Grade, l?: Lit): Effect[] {
  let to = effects;
  if (grade) {
    // First when nothing coloured it: a grade after a crop fills the hole with black.
    const at = Math.max(0, to.findIndex(colours));
    to = to.filter((e) => !colours(e)).toSpliced(at, 0, effect(grade));
  }
  if (!l) return to;
  to = to.filter((e) => !isWindow(e));
  if (!l.effect) return to;
  // The clip's own grade comes first, even one that does nothing yet, or the window is taken for it.
  if (!to.some((e) => e.name === "grade" && !e.mask)) to = [effect(GRADE_DEFAULTS), ...to];
  return to.toSpliced(to.findLastIndex(colours) + 1, 0, l.effect);
}

/**
 * Grades a project's footage as one order asks, all of it or `clips`, or a
 * place at a time. `clips` grades what it names whatever it is. Places don't:
 * a call that puts a whole video in them must leave a grade somebody made,
 * and a screen, as they are.
 */
export async function gradeProject(
  file: string,
  order: Order | Place[],
  clips?: string[],
  progress?: Progress,
) {
  editInThread(file);
  const places = Array.isArray(order) ? order : undefined;
  const asked: Order = Array.isArray(order) ? {} : { ...order };
  const { film, relight, camera } = asked;
  // What's white in one light isn't in another, so a point is only for the clips it's said to be for.
  const named = clips ?? (asked.white?.clip === undefined ? undefined : [asked.white.clip]);
  if (asked.white && !named)
    throw new Error("`white` needs `clips`: the ones in the light it's read off.");
  if (relight !== undefined && !named)
    throw new Error("`relight` needs `clips`: the ones whose people are in shade.");
  if (camera && !clips)
    throw new Error("`cast` and `exposure` need `clips`: one camera's fault isn't every clip's.");
  if (asked.white) asked.white = { ...asked.white, clip: asked.white.clip ?? named?.[0] };
  const { project, created } = load(file);
  if (created) throw new Error(`No project at ${file}; make one with \`edit\`.`);
  const dir = dirname(file);
  const { shots, items, left } = await footageIn(project, dir, named, !!relight);
  const inPlace = places && placed(project, places, shots, left);
  // One forgotten stands out beside the rest once they're graded.
  const bare = inPlace
    ? shots.filter((s) => !saidOf(s.base) && !inPlace.some((p) => p.id === s.id))
    : [];
  const lost = (id: string, why: string) => {
    left[id] = why;
  };
  const seen = (await seeOnce(inPlace ?? shots, lost, progress)).filter((s) => {
    if (named || !s.drawn) return true;
    left[s.id] = "a screen, a slide or a drawing: its colours are what its maker chose";
    return false;
  });
  const others = () => (Object.keys(left).length ? { left_alone: left } : {});
  if (!seen.length) return { saved: null, ...others() };
  const was = (id: string) => items.get(id)?.effects ?? [];
  if (film === "all") {
    const before = (id: string) => drawn(ungraded(was(id)), dir);
    const based = camera ? seen.map((s) => told(s, camera)) : seen;
    return { saved: null, ...(await everyFilm(based, asked, before)), ...others() };
  }

  const done: Done[] = [];
  if (!places) done.push(await gradeSome(seen, asked, false));
  for (const { clips, ...order } of places ?? []) {
    const mine = seen.filter((s) => clips.includes(s.id));
    if (mine.length) done.push(await gradeSome(mine, order, true));
  }
  const graded = done.flatMap((d) => d.graded);
  const light = new Map(done.flatMap((d) => [...d.light]));
  const fitted = new Set(done.flatMap((d) => (d.scenes ? d.graded.map((s) => s.id) : [])));
  const next = ({ id, grade }: Graded, effects: Effect[]) =>
    regraded(effects, fitted.has(id) ? grade : undefined, light.get(id));
  let n = 0;
  const groups = done.flatMap(({ order, scenes, graded }) =>
    (scenes ?? [undefined]).map((scene) => {
      const rows = distinct(scene?.shots ?? graded).map((same) => ({ n: ++n, same }));
      return { order, scene, rows };
    }),
  );
  // Drawn before anything is saved, so a call that fails or is stopped has changed nothing.
  const drew = await sheets(
    groups.flatMap(({ rows }) =>
      rows.map(({ same }) => {
        const shot = same[0] as Graded;
        const now = was(shot.id);
        const before = fitted.has(shot.id) ? ungraded(now) : now;
        return { shot, looks: [before, next(shot, now)].map((e) => drawn(e, dir)) };
      }),
    ),
  );
  callSignal()?.throwIfAborted();
  const saved = await saveOver(file, graded, items, next, left);
  if (saved) saveVersion(dir);
  const words = groups.map(({ order, scene, rows }) => ({
    pairs: rows.map(({ n, same }) => `${n}: ${same.map((s) => s.id).join(" ")}`).join(", "),
    ...(scene ? { film: scene.film, ...sceneWords(scene, order) } : {}),
  }));
  const apart = places ? Object.assign({}, ...done.map((d) => apartWords(d.scenes ?? []))) : {};
  return {
    saved: saved ? file : null,
    sheets: drew,
    ...(await faceless()),
    ...(fitted.size ? { numbers: NUMBERS } : places ? {} : words[0]),
    ...(light.size
      ? { relit: Object.fromEntries([...light].map(([id, { said }]) => [id, said])) }
      : {}),
    ...(fitted.size || places ? { scenes: words } : {}),
    ...(Object.keys(apart).length ? { apart, apart_means: APART } : {}),
    ...(bare.length ? { in_no_place: bareWords(bare.map((s) => s.id)) } : {}),
    ...others(),
  };
}

const bareWords = (ids: string[]) =>
  `${ids.slice(0, 12).join(", ")}${ids.length > 12 ? ` and ${ids.length - 12} more` : ""}: never graded, so they stay as they came beside the rest`;

/**
 * The shots of `places`, in the order they name them, each read as its place
 * needs. `left` keeps only what's in one, and any layer over them all.
 */
function placed(
  project: Project,
  places: Place[],
  shots: Shot[],
  left: Record<string, string>,
): Shot[] {
  const known = [...project.clips, ...project.inserts].map((c) => c.id);
  const named = places.flatMap((p) => p.clips);
  const unknown = named.filter((id) => !known.includes(id));
  if (unknown.length)
    throw new Error(`No clip ${unknown.join(", ")} in the project; it has ${known.join(", ")}.`);
  for (const id of known) if (!named.includes(id)) delete left[id];
  return places.flatMap(({ clips, relight }) =>
    clips.flatMap((id) =>
      shots.filter((s) => s.id === id).map((s) => ({ ...s, follow: !!relight })),
    ),
  );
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
