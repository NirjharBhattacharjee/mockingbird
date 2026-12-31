/**
 * Grading footage as a film's colourist would (`color_grade`,
 * docs/COLOUR_FILM.md): one file's stretch, or every clip of a project. The
 * clips cut from one take share a tone curve and a balance, so a jump cut
 * doesn't show, and each shot's faces and edges are fitted on their own. Two
 * takes land in the same place because they're fitted to the same aims.
 */
import { checkGrade, correction, GRADE_DEFAULTS, type Grade } from "@mockingbird/grade";
import {
  cameraGrade,
  FILM_MOODS,
  type Film,
  type FilmLight,
  type FilmResult,
  filmGrade,
  forPeople,
  saidOf,
} from "@mockingbird/grade/film";
import { pool, sameLight, type Tones } from "@mockingbird/grade/film-read";
import { FaceFinder } from "@mockingbird/matte/faces";
import { callSignal } from "@mockingbird/motion/children";
import { inBatches } from "../render/batch.ts";
import { patch, type Seen, type Shot, see } from "./see.ts";

/** What `film` takes: a mood, or only the camera's faults put right. */
export const FILMS = [...FILM_MOODS, "off"] as const;

export type Ask = {
  /** Each one left out stays what a shot was last graded for: at first `natural`, all of it, in `auto` light. */
  film?: Film;
  strength?: number;
  light?: FilmLight;
  /** A point of a shot's picture that's white or grey, 0 to 1 across and down. */
  white?: { clip?: string; x: number; y: number; at?: number };
};

/** Told how many shots are read, `done` of `total`: what an MCP call's progress takes. */
export type Progress = (done: number, total: number, message?: string) => void;
export type Graded = Seen & { grade: Grade };
/** Clips of one take, which share a grade, how much of it they got, and what it measured. */
export type Scene = Omit<FilmResult, "grade"> & {
  film: Film;
  strength: number;
  light: FilmLight;
  shots: Graded[];
  /** How they read before the call said anything of their camera: `before` has its `cast` and `exposure` in it. */
  was?: Tones;
};

/** One for the process, loaded when it's first needed. It holds about 75 MB. */
let finder: Promise<FaceFinder | undefined> | undefined;
function faceFinder() {
  finder ??= FaceFinder.load().catch(() => {
    finder = undefined;
    // Without it a face is only skin's colour: a worse grade, not a failed one.
    return undefined;
  });
  return finder;
}

/** Has the next grade load it again: a test of what happens without it can't have it loaded already. */
export const dropFaceFinder = () => {
  finder = undefined;
};

/** What a reply says when the face model can't be loaded, and nothing when it can. */
export const faceless = async () =>
  (await faceFinder())
    ? {}
    : {
        face_model:
          "The face model couldn't be loaded, so people were found by skin's colour alone and `relight` can't work: look at them closely. Reinstalling mockingbird puts it back.",
      };

/** Reads `shots`, three at a time, telling `progress` as they come. One that can't be read is left out, and `lost` hears why. */
export async function seeAll(
  shots: Shot[],
  lost: (id: string, why: string) => void,
  progress?: Progress,
): Promise<Seen[]> {
  const faces = await faceFinder();
  const seen: (Seen | undefined)[] = [];
  let done = 0;
  await inBatches(shots, 3, async (shot, i) => {
    try {
      seen[i] = await see(shot, faces);
      if (!seen[i]) lost(shot.id, "it has no picture");
    } catch (error) {
      // A call that's been stopped stops here, and isn't a clip that can't be read.
      callSignal()?.throwIfAborted();
      lost(shot.id, (error as Error).message);
    }
    progress?.(++done, shots.length, `Read ${shot.id}`);
  });
  return seen.filter((s): s is Seen => !!s);
}

/**
 * The light a shot is graded for: what the call says, or else what was said
 * before. A cast somebody gave stays whole under `auto` and `keep`: a grade from
 * when temperature and tint held only a stop of one has the rest in the fit.
 */
function lightFor(ask?: FilmLight, was?: FilmLight): FilmLight {
  const rest = typeof was === "object" && "cast" in was && (was.cast.warm || was.cast.green);
  return (rest && (ask === "auto" || ask === "keep") ? was : ask) ?? was ?? "auto";
}

/**
 * Grades `seen`, a take at a time, in the order the takes first appear. In
 * one `place`, somebody who sees them says they share a room, a light and a
 * camera, so they share a grade whatever file they're from and however they
 * read: what's in view moves a reading further than one light does.
 */
export async function gradeAll(seen: Seen[], ask: Ask, place = false): Promise<Scene[]> {
  /** What a shot is graded for and from: two that differ in it share nothing. */
  const spot = ask.white && { white: await whiteAt(seen, ask.white) };
  const how = ({ base }: Seen) => {
    const was = saidOf(base);
    return {
      film: ask.film ?? was?.film ?? "natural",
      strength: ask.strength ?? was?.strength ?? 1,
      light: spot ?? lightFor(ask.light, was?.light),
      from: correction(base),
    };
  };
  const scenes: Seen[][] = [];
  for (const x of seen) {
    const own = JSON.stringify(how(x));
    const scene = scenes.find(
      ([a]) =>
        a &&
        (place || (a.path === x.path && sameLight(a.read, x.read))) &&
        JSON.stringify(how(a)) === own,
    );
    if (scene) scene.push(x);
    else scenes.push([x]);
  }
  const out: Scene[] = [];
  for (const shots of scenes) {
    const px = pool(shots.map((x) => x.px));
    const { base } = shots[0] as Seen;
    const { film, strength, light } = how(shots[0] as Seen);
    const { grade, ...r } =
      film === "off"
        ? cameraGrade(px, base, strength, light)
        : filmGrade(px, base, film, strength, light);
    out.push({
      ...{ ...r, film, strength, light },
      shots: shots.map((x) => ({
        ...x,
        grade: forPeople(x.px, grade, x.base, film, strength, !x.split),
      })),
    });
    // A fit holds the thread for a third of a second: let the client's messages through.
    await Bun.sleep(0);
  }
  return out;
}

async function whiteAt(seen: Seen[], { clip, x, y, at }: NonNullable<Ask["white"]>) {
  const shot = clip === undefined ? seen[0] : seen.find((s) => s.id === clip);
  if (!shot) throw new Error(`white.clip is ${clip}, which isn't one of the clips being graded.`);
  return Array.from(await patch(shot, { x, y, at: at ?? shot.at }));
}

/** `grade` as an effect: what isn't at its default. */
export function effect(grade: Grade) {
  const g = checkGrade(grade);
  if (!g.ok) throw new Error(`The fit made a grade that doesn't check: ${g.error}`);
  const set = Object.entries(g.grade).filter(
    ([k, v]) => v !== GRADE_DEFAULTS[k as keyof typeof GRADE_DEFAULTS],
  );
  return { name: "grade", ...Object.fromEntries(set) };
}
