/** A match's metrics in words (docs/COLOUR.md §9): what to read to decide whether to adjust. */
import { correction, GRADE_DEFAULTS, type Metrics, ZONES } from "@mockingbird/grade";
import {
  type FilmRead,
  pickFaces,
  pool,
  readFilm,
  readTones,
  sameLight,
  stopsOff,
  type Tones,
} from "@mockingbird/grade/film-read";
import { footageWords } from "@mockingbird/grade/footage";
import { gradeAll } from "@mockingbird/grade/solve";
import { MANY } from "../inspect/samples.ts";
import type { Graded, Scene } from "./grade.ts";
import type { Order } from "./project.ts";
import type { Seen } from "./see.ts";

/** A delta of Oklab a, b or L as "0.02 redder", or nothing when it's under 0.005. */
const by = (v: number, plus: string, minus: string) =>
  Math.abs(v) < 0.005 ? undefined : `${Math.abs(v).toFixed(3)} ${v > 0 ? plus : minus}`;

/** `m`, the clip against the reference, one line each: the distances, each zone, skin, the palette. */
export function metricWords(m: Metrics): string[] {
  const lines = [
    `distance to the reference ${m.swGrade.toFixed(2)} JND (tone ${m.swTone.toFixed(2)}, colour ${m.swColour.toFixed(2)}; all of the picture ${m.sw.toFixed(2)}); under 1 is not noticeable`,
    `tone curve: lightness ${m.tone.w1.toFixed(3)} apart, ${m.tone.curveDist.toFixed(3)} once the medians agree`,
  ];
  for (const z of ZONES) {
    const d = m.zones[z];
    const parts = [
      by(d.da, "redder", "greener"),
      by(d.db, "yellower", "bluer"),
      by(d.dl, "lighter", "darker"),
    ].filter(Boolean);
    lines.push(`${z}: ${parts.length ? `${parts.join(", ")} than the reference` : "matches"}`);
  }
  if (m.skin)
    lines.push(
      `skin: hue ${m.skin.dh.toFixed(1)}° from the reference's (counter-clockwise is +), chroma ×${m.skin.cRatio.toFixed(2)}, lightness ${m.skin.dl.toFixed(3)}`,
    );
  lines.push(
    `palette: ${m.palette.emd.toFixed(1)} ΔE2000 to move one to the other${m.palette.unmatched.length ? `; the reference's colours ${m.palette.unmatched.join(", ")} have none like them in the clip` : ""}`,
  );
  return lines;
}

/** Stops off neutral in words, or nothing when it's too little to see. */
const stops = (v: number, plus: string, minus: string) =>
  Math.abs(v) < 0.05 ? undefined : `${Math.abs(v).toFixed(2)} stops ${v > 0 ? plus : minus}`;
const tint = (l: { warm: number; green: number }) =>
  [stops(l.warm, "warm", "cool"), stops(l.green, "green", "magenta")].filter(Boolean).join(" and ");

/** How to read `sceneWords`' numbers, said once. */
export const NUMBERS =
  "before > after. light: read off what's bright and plain, and what was taken out. tone: luma's 5th, 50th and 95th percentiles. colour: chroma's 95th. faces: hue, chroma and luma (finished films: 41 to 58°, 0.03 to 0.09)";

/** How sure a reading of the light has to be to say anything of it. */
const SURE = 0.2;

/** Whether a light is far enough off neutral to ask what it is. */
const far = ({ warm, green }: { warm: number; green: number }) =>
  Math.abs(warm) > 0.35 || Math.abs(green) > 0.15;

/** What was taken out of a scene's light, and what somebody said of it. */
function lightWords({ before, took, light, shots }: Scene, alone?: boolean): string {
  const read = before.light.sure >= SURE;
  if (typeof light === "object" && "cast" in light) {
    const { temperature = 0, tint: t = 0 } = shots[0]?.base ?? {};
    const { cast } = light;
    const own = { warm: cast.warm - temperature / 100, green: cast.green + t / 200 };
    const rest = tint(cast);
    const now = { warm: before.light.warm - took.warm, green: before.light.green - took.green };
    const where = `temperature ${temperature}, tint ${t}${rest && `, and ${rest} in the fit`}`;
    const all = tint(own) || "too little to see";
    // Read again it goes by other surfaces, and a cast that's out can seem to be there still.
    const off = `, sure ${before.light.sure.toFixed(1)} of 1, off what's bright and plain: a light's colour, or a wall's own`;
    return `the camera's, taken out: ${own.warm || own.green ? `${all} (${where})` : "nothing"}; now ${
      read
        ? `reads ${tint(now) || "neutral"}${far(now) ? off : ""}`
        : "there's nothing bright and plain enough to read it off"
    } (\`cast\`)`;
  }
  // It holds for the next grade too, so whoever reads this can take it back.
  const said =
    typeof light === "object"
      ? " (`white`, off the point given)"
      : light === "auto"
        ? ""
        : ` (\`light: "${light}"\`)`;
  return `${
    read
      ? `${tint(before.light) || "neutral"}; took out ${tint(took) || "nothing"}`
      : `nothing bright and plain enough to read it off, so it stays as it came: ${alone ? "" : "`cast` or "}\`white\` if it's wrong`
  }${said}`;
}

/**
 * How some clips read together through settings of their own, before `now`, the same clips with
 * what a call said of their camera. Whose pixels are a face's is read off `now`: in a deep cast
 * a face hasn't the colour of one.
 */
export function tonesBefore(clips: Seen[], now: Seen[]): Tones {
  const [was, is] = [clips, now].map((all) =>
    pool(all.map(({ px, base }) => ({ ...px, rgb: gradeAll(px.rgb, correction(base)) }))),
  ) as [Seen["px"], Seen["px"]];
  return readTones(was.rgb, was, pickFaces(is.rgb, is));
}

/** Skin's hue, chroma and luma in words. A red a hair past magenta is 0, not -0. */
export const skinWords = ({ hue, chroma, luma }: NonNullable<Tones["skin"]>) =>
  `${Math.round(hue) || 0}° ${chroma.toFixed(3)} ${luma.toFixed(2)}`;

/** What a call asked for, as far as its words go. `alone` is a file in no project: `color_read` can't open it, and its camera's settings go in `base`. */
type Asked = Pick<Order, "relight" | "camera"> & { alone?: boolean };

/** What a scene's grade measured and did (docs/COLOUR_FILM.md). `asked` is what the call asked for. */
export function sceneWords(scene: Scene, asked: Asked) {
  const { after, strength } = scene;
  const before = scene.was ?? scene.before;
  const both = (f: (r: Tones) => string) => `${f(before)} > ${f(after)}`;
  const doubts = doubtsOf(scene, asked);
  return {
    ...(strength === 1 ? {} : { strength }),
    light: lightWords(scene, asked.alone),
    tone: both((r) => [1, 3, 5].map((i) => (r.q[i] as number).toFixed(2)).join(" ")),
    colour: both((r) => r.chroma.toFixed(3)),
    ...(before.skin?.face && after.skin
      ? {
          faces: both(({ skin }) => (skin ? skinWords(skin) : "none")),
        }
      : {}),
    ...(doubts.length ? { doubts } : {}),
  };
}

/**
 * How many stops darker or lighter than most clips a scene may read before something in it has to
 * explain that. Of 79 clips, 13% read darker as they came and 8% lighter; made 1 to 2 stops too dark
 * 78% do, and 0.7 to 1.5 too light 62%.
 */
const FAR = { dark: -0.9, light: 0.8 };
/** For one that reads as log, which is doubted anyway: less far off gets its number, for Rec.709. */
const LOG_DARK = -0.5;
/** Past this many there's no number to give: it's a night, a title or a blank wall, or there's too little left in it. */
const MOST = 3;
/** How far off most clips a picture is (`stopsOff`), in words. */
export function stopsWords(off: number): string {
  const by = Math.abs(off) > MOST ? `more than ${MOST}` : Math.abs(off).toFixed(1);
  if (by === "0.0") return "as light as most";
  return `${by} stops ${off > 0 ? "lighter" : "darker"} than most`;
}

/** What may have made a scene dark or bright, `exposure` said or not, which only somebody who sees it can tell. */
function brightDoubt(
  { before, after, shots }: Scene,
  { camera, alone }: Asked,
  dark = FAR.dark,
): string | undefined {
  if (camera?.exposure === 0) return;
  const { exposure: own, input } = shots[0]?.base ?? GRADE_DEFAULTS;
  const off = stopsOff(before, input);
  const [was, is] = [before.q[6] as number, after.q[6] as number];
  const up = is > 1.3 * was ? (2.4 * Math.log2(is / was)).toFixed(1) : undefined;
  const where = alone ? "with `rolloff: 1` in `base`" : "on these clips";
  const all = own - off;
  // 0 is no answer to one that has an exposure: it would take that off.
  const right = own || alone ? "" : "; 0 says it's right as it is";
  const back =
    Math.abs(off) > MOST || Math.abs(all) > 5
      ? ""
      : ` \`exposure\` ${all.toFixed(1)} ${where} puts all of it back${right}.`;
  const how = `${own ? `With \`exposure\` ${Number(own.toFixed(2))} it's` : "It came"} ${stopsWords(off)} clips`;
  if (off > FAR.light)
    return `${how}: a bright sky, fog, snow or a white wall filling the picture, or a camera set too bright.${back}`;
  if (off >= dark && !up) return;
  const first =
    off < dark
      ? `${how}: a night, a light in the picture, something dark filling it, or a camera set too dark.${up ? ` The grade brought it up ${up}.` : ""}${back}`
      : `Nothing in it was bright, so the grade brought it up ${up} stops. A day shot made too dark wants \`exposure\`, in stops, ${where}.`;
  return `${first} A night or a fog that's meant to be like that wants a lower \`strength\`, or film "moody"; look for noise too.`;
}

/** Whether footage is log that nobody has said is log, and what a flat picture can be besides. */
const flatWords = (kind: Seen["kind"]) =>
  kind.kind === "log"
    ? footageWords(kind)
    : `flat and dull (${kind.signs.join(", ")}): haze, too little light, or log with no \`input\` set, which is milky all over, its blacks too. Ask the user if the camera shot log. If nobody can say, take it as Rec.709, and its \`exposure\` works like any other's.`;

/** What only somebody who sees the picture can settle, and what to do about it. */
function doubtsOf(scene: Scene, asked: Asked): string[] {
  const { before, was: came = before, after, took, shots, light } = scene;
  const out: string[] = [];
  // All but black: there's nothing to doubt.
  if ((before.q[6] as number) < 0.05) return out;
  const left = { warm: before.light.warm - took.warm, green: before.light.green - took.green };
  const tinted = before.light.sure > SURE && far(left);
  const point = "`white`, on something in it that's white or grey, takes out all that reads";
  if (tinted && light === "auto")
    out.push(
      `The light reads ${tint(before.light)}, and ${tint(left)} is still there: more often than not that's the place (a lamp, a low sun, sand, a hazy sky, a wall of one colour). If white things look tinted, the camera was set wrong: ${
        asked.alone
          ? point
          : "`color_read` measures one, and `cast` takes out what it reads. `white` does both off a point"
      }, and light "white" goes by the reading here.`,
    );
  if (tinted && light === "white")
    out.push(
      `The light reads ${tint(before.light)}, and ${tint(left)} is still there: light "white" goes only so far on what it reads by itself. ${
        asked.alone
          ? point
          : "`cast` takes out all you say, once `color_read` has measured something white or grey, and `white` all that a point on one reads"
      }.`,
    );
  for (const { id, cuts } of shots.filter((s) => s.cuts.length)) {
    const at = cuts.slice(0, 5).map((c) => Number(c.toFixed(2)));
    const least = cuts.length < MANY ? "" : "at least ";
    const more =
      cuts.length > at.length ? ` and ${least}${cuts.length - at.length} more times` : "";
    out.push(
      `${id} cuts to another picture at ${at.join(", ")} s of its file${more}, and one grade can't suit them all. Split it there (\`edit\`'s {op:"split", id, at}) and grade again.`,
    );
  }
  const odd = shots.find((s) => s.kind.kind !== "display" && s.base.input === "rec709");
  if (odd) out.push(`${odd.id}: ${flatWords(odd.kind)}`);
  // Read off log, stops aren't stops of light, but a clip that's only too dark can read as log:
  // the dark number is still said, for Rec.709. Log reads light for its curve alone.
  const log = odd?.kind.kind === "log" ? odd : undefined;
  const bright =
    log && stopsOff(before, log.base.input) > FAR.light
      ? undefined
      : brightDoubt(scene, asked, log ? LOG_DARK : FAR.dark);
  if (bright) out.push(log ? `If ${log.id} is Rec.709 and not log: ${bright}` : bright);
  const face = after.skin?.face ? after.skin : undefined;
  if (face && came.skin && came.skin.luma > 0.78)
    out.push(
      `The faces came in burnt (luma ${came.skin.luma.toFixed(2)}): what's white in them has no colour left to bring back.`,
    );
  if (face && asked.relight === undefined && face.luma < 0.3 && (after.q[5] as number) > 0.6)
    out.push(
      `The faces are dark (luma ${face.luma.toFixed(2)}) in a bright picture. If they're in shade, \`relight\` 1 to 1.5 on these clips puts a soft window of light on them. If it's dark skin in good light, it's right as it is.`,
    );
  if (face && (face.hue < 32 || face.hue > 66 || face.chroma > 0.1))
    out.push(
      `The faces are still ${face.hue < 32 ? "pink or red" : face.hue > 66 ? "yellow or green" : "strongly coloured"} (hue ${face.hue.toFixed(0)}°, chroma ${face.chroma.toFixed(3)}; finished films sit at 41 to 58 and 0.03 to 0.09). A coloured light on them is fine; anything else isn't: look at a full-size still.`,
    );
  return out;
}

/** How to read `apartWords`, said once. */
export const APART =
  "clips that read unlike the first of their place: as the camera made them > less what `cast`, `exposure` and the balance took out of each, by arithmetic and not a second look. Either what's in view differs, or it's a second camera, which is a place of its own.";

/** A shot's light and tones as its camera made them, which are its log's own until they're through its `input`. */
function cameraRead({ px, read, base: { input } }: Graded): FilmRead {
  if (input === "rec709") return read;
  const rgb = gradeAll(px.rgb, { ...GRADE_DEFAULTS, input });
  return readFilm(rgb, px, pickFaces(rgb, px), input);
}

/** What a scene's grade took out of a shot: stops of warmth and of green, and of light. */
const takenOut = ({ took }: Scene, { base }: Graded) => ({
  warm: took.warm - base.temperature / 100,
  green: took.green + base.tint / 200,
  light: -base.exposure,
});

/** The clips of one place, graded as `scenes`, that aren't read as in its first clip's light, by id: in what, and how far. */
export function apartWords(scenes: Scene[]): Record<string, string> {
  const all = scenes.flatMap((scene) =>
    scene.shots.map((s) => ({ id: s.id, scene, read: cameraRead(s), out: takenOut(scene, s) })),
  );
  const [first] = all;
  if (!first) return {};
  return Object.fromEntries(
    all
      .filter((c) => !sameLight(first.read, c.read))
      .map((c) => {
        // As `sameLight` has it, in stops of light.
        const tone = (i: number) => {
          const [is, was] = [c, first].map((v) => (v.read.q[i] as number) + 0.02) as [
            number,
            number,
          ];
          return 2.4 * Math.log2(is / was);
        };
        const less = (k: keyof typeof c.out) => c.out[k] - first.out[k];
        const row = (what: string, was: number, out: number, plus: string, minus: string) => {
          const say = (v: number) =>
            Math.abs(v) < 0.05 ? "alike" : `${Math.abs(v).toFixed(2)} ${v > 0 ? plus : minus}`;
          const [then, now] = [say(was), say(was - out)];
          if (then === "alike" && now === "alike") return [];
          return [`${what} ${then}${c.scene === first.scene ? "" : ` > ${now}`}`];
        };
        const dim = [first, c].find((v) => v.read.shown.sure < SURE);
        const [a, b] = [first.read.shown, c.read.shown];
        const parts = [
          ...(dim
            ? [`warmth and green unknown: nothing bright and plain enough in ${dim.id}`]
            : [
                ...row("warmth", b.warm - a.warm, less("warm"), "warmer", "cooler"),
                ...row("green", b.green - a.green, less("green"), "greener", "more magenta"),
              ]),
          ...row("middle", tone(3), less("light"), "lighter", "darker"),
          ...row("highlights", tone(5), less("light"), "lighter", "darker"),
        ];
        const same = c.scene === first.scene ? "; they share one grade, so as far apart after" : "";
        return [c.id, `beside ${first.id}, in stops: ${parts.join(", ")}${same}`];
      }),
  );
}
