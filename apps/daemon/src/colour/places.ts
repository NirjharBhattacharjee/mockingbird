/**
 * What `color_grade` is told, checked: how to grade some clips, what the
 * camera put in that shouldn't be there, and which clips are one place.
 */

import type { Grade } from "@mockingbird/grade";
import { FILM_LIGHTS, type FilmLight } from "@mockingbird/grade/film";
import { FILMS } from "./grade.ts";
import type { Order, Place } from "./project.ts";

type Args = Record<string, unknown>;

/** The most of a cast one call takes out, in stops, and the most of that a clip's own temperature and tint hold. */
const MOST = { orange: 3, blue: 3, green: 1.5, magenta: 1.5 } as const;
const [WARM, GREEN] = [1, 0.5];
const PLACES = 40;
/** What a place takes besides its clips. */
const TOLD = ["film", "strength", "light", "cast", "exposure", "relight"] as const;

const list = (words: readonly string[]) => words.map((w) => `\`${w}\``).join(", ");
const round = (v: number) => Number(v.toFixed(4));

function within(value: unknown, min: number, max: number, what: string): number {
  const n = Number(value);
  if (value === null || !Number.isFinite(n) || n < min || n > max)
    throw new Error(`${what} must be from ${min} to ${max}; got ${JSON.stringify(value)}`);
  return n;
}

function objectOf(value: unknown, takes: readonly string[], what: string, why: string): Args {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${what} ${why}`);
  const odd = Object.keys(value).filter((k) => !takes.includes(k));
  if (odd.length) throw new Error(`${what} takes ${list(takes)}, not ${list(odd)}.`);
  return value as Args;
}

/** `clips`: nothing for all of them. Anything else that isn't a list of ids would grade them all too. */
export function ids(value: unknown, what = "clips"): string[] | undefined {
  if (value == null) return;
  if (Array.isArray(value) && value.length && value.every((v) => typeof v === "string"))
    return value;
  const or = what === "clips" ? "; leave it out to grade them all" : "";
  throw new Error(`${what} is a list of ids, such as ["c2"]${or}.`);
}

/**
 * A cast as settings: temperature and tint, which work in scene light and
 * which `strength` and later grades leave alone, as far as they go, and what
 * they can't hold as the light of the fit.
 */
function castOf(value: unknown, what: string) {
  const takes = Object.keys(MOST) as (keyof typeof MOST)[];
  const why = "is what the camera put in, such as {blue: 0.7}; {} says it had the light right.";
  const a = objectOf(value, takes, what, why);
  const of = (k: keyof typeof MOST) =>
    a[k] === undefined ? 0 : within(a[k], 0, MOST[k], `${what}.${k}`);
  const off = (plus: keyof typeof MOST, minus: keyof typeof MOST) => {
    const [p, m] = [of(plus), of(minus)];
    if (p && m) throw new Error(`${what} is off one way or the other: ${plus} or ${minus}.`);
    return p - m;
  };
  const [warm, green] = [off("orange", "blue"), off("green", "magenta")];
  const held = (v: number, most: number) => Math.min(most, Math.max(-most, v));
  const [w, g] = [held(warm, WARM), held(green, GREEN)];
  return {
    camera: { temperature: round(0 - 100 * w), tint: round(200 * g) },
    light: { cast: { warm: round(warm - w), green: round(green - g) } } satisfies FilmLight,
  };
}

/** How to grade some clips, from a call's arguments or one of its places', which `at` names. `white` is a call's own. */
export function orderOf(a: Args, films: readonly string[] = FILMS, at = ""): Order {
  const one = <T extends string>(k: string, of: readonly string[]) => {
    if (a[k] === undefined) return;
    if (!of.includes(a[k] as string)) throw new Error(`${at}${k} must be one of ${of.join(", ")}`);
    return a[k] as T;
  };
  const part = (k: string, min: number, max: number) =>
    a[k] === undefined ? undefined : within(a[k], min, max, `${at}${k}`);
  const cast = a.cast === undefined ? undefined : castOf(a.cast, `${at}cast`);
  // `keep` beside it agrees: what the cast doesn't name is the light's own.
  const other = ["light", "white"].filter(
    (k) => a[k] != null && !(k === "light" && a[k] === "keep"),
  );
  if (cast && other.length)
    throw new Error(`${at}cast says all there is to say of the light: leave out ${list(other)}.`);
  const exposure = part("exposure", -5, 5);
  const camera: Partial<Grade> = {
    ...cast?.camera,
    ...(exposure === undefined ? {} : { exposure }),
  };
  return {
    film: one<NonNullable<Order["film"]>>("film", films),
    light: cast?.light ?? one<(typeof FILM_LIGHTS)[number]>("light", FILM_LIGHTS),
    strength: part("strength", 0, 1),
    relight: part("relight", 0, 2.5),
    camera: Object.keys(camera).length ? camera : undefined,
  };
}

/** `places`, each with its clips, or nothing when the call has none. */
export function placesOf(a: Args): Place[] | undefined {
  if (a.places === undefined) return;
  const also = ["clips", "white", ...TOLD].filter((k) => a[k] !== undefined);
  if (also.length)
    throw new Error(
      `Each of \`places\` says its own: move ${list(also)} into a place, or drop it.`,
    );
  if (!Array.isArray(a.places) || !a.places.length || a.places.length > PLACES)
    throw new Error(`places is a list of 1 to ${PLACES}, such as [{clips: ["c1", "c3"]}]`);
  const where = new Map<string, number>();
  return a.places.map((value: unknown, i) => {
    const what = `places[${i}]`;
    const place = objectOf(value, ["clips", ...TOLD], what, `is an object with \`clips\`.`);
    const clips = [...new Set(ids(place.clips, `${what}.clips`))];
    if (!clips.length) throw new Error(`${what} needs \`clips\`: the ids of the clips in it.`);
    for (const id of clips) {
      const before = where.get(id);
      if (before !== undefined)
        throw new Error(`${id} is in places[${before}] and ${what}: a clip is in one place.`);
      where.set(id, i);
    }
    return { clips, ...orderOf(place, FILMS, `${what}.`) };
  });
}
