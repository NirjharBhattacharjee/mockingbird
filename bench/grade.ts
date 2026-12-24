/**
 * `bun run bench:grade` (docs/COLOUR_FILM.md): is a grade right, and is it
 * good? Every method grades the same shots of a finished film, and
 * `evals/grade-checks.ts` scores each picture.
 *
 * It judges itself first. The film's own colourist has to pass, and bad
 * grades have to fail, a look laid on with no correction above all. The film
 * grade is only held to a floor: the checks are one film's taste, and blind
 * judges put `natural` above that film's own colourist (docs/COLOUR_BENCH.md).
 * The floor is there for the change that breaks it, such as the one that left
 * dim pictures' blacks milky and took it to 43%. It exits with 1 when any of
 * these fails.
 *
 * The shots are the half the film grade's tone lines were not fitted on,
 * less the ones that are mostly neon effects: one ungraded frame each, in
 * linear light, and the same frame as the film shipped it. Tears of Steel,
 * (CC) Blender Foundation | mango.blender.org, CC-BY 3.0. About 330 MB,
 * fetched once into `MOCKINGBIRD_BENCH_COLOUR` (default
 * `~/.cache/mockingbird-bench/colour`).
 *
 * `bun run bench:grade "film natural" "film warm"` runs those methods and nothing else;
 * `--why` lists every check they fail.
 */
// bench/ isn't a workspace, so the packages are imported by path.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { apart, gradeChecks, passes, recovered } from "../evals/grade-checks.ts";
import { gradePixel, parseCube } from "../packages/grade/src/bake.ts";
import { displayToOklab, luma, toLch } from "../packages/grade/src/colour.ts";
import {
  cameraGrade,
  FILM_MOODS,
  type FilmLight,
  filmGrade,
  type Mood,
} from "../packages/grade/src/film.ts";
import { type Face, GRADE_DEFAULTS, type Grade } from "../packages/grade/src/index.ts";
import type { V3 } from "../packages/grade/src/inputs.ts";
import SHOTS from "./grade-shots.json";

const CACHE =
  process.env.MOCKINGBIRD_BENCH_COLOUR ?? join(homedir(), ".cache", "mockingbird-bench", "colour");
const FILM = "https://media.xiph.org/tearsofsteel";
const [W, H] = [240, 100];
/** Every fifth pixel is plenty for the checks. */
const EVERY = 5;

type Shot = { exr: string; frame: number; faces?: [number, number, number, number][] };
type Pair = {
  id: string;
  light: Float32Array;
  film: V3[];
  face: (i: number) => number;
  faces: Face[];
};

// ── The footage ──
async function fetched(url: string, file: string): Promise<string> {
  if (await Bun.file(file).exists()) return file;
  const r = await fetch(url, { headers: { "user-agent": "colour-bench/1.0" } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  mkdirSync(dirname(file), { recursive: true });
  await Bun.write(file, await r.arrayBuffer());
  return file;
}

async function pixels(file: string, format: string): Promise<ArrayBuffer> {
  const p = Bun.spawn(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-i", file],
      ...["-vf", `scale=${W}:${H}:flags=area,format=${format}`, "-f", "rawvideo", "-"],
    ],
    { stdout: "pipe" },
  );
  const bytes = await new Response(p.stdout).arrayBuffer();
  if ((await p.exited) !== 0)
    throw new Error(`ffmpeg couldn't read ${file}; delete it to fetch it again`);
  return bytes;
}

async function pair(id: string, s: Shot): Promise<Pair> {
  const png = `graded_edit_final_${String(s.frame + 1).padStart(5, "0")}.png`;
  const [exr, end] = await Promise.all([
    fetched(`${FILM}/tearsofsteel-frames-exr/${s.exr}`, join(CACHE, "tos-linear", `${id}.exr`)),
    fetched(`${FILM}/tearsofsteel-1080-png/${png}`, join(CACHE, "tos-graded", png)),
  ]);
  const [gbr, rgb] = await Promise.all([
    pixels(exr, "gbrpf32le").then((b) => new Float32Array(b)),
    pixels(end, "rgb48le").then((b) => new Uint16Array(b)),
  ]);
  const n = W * H;
  const light = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) light.set([gbr[2 * n + i], gbr[i], gbr[n + i]] as number[], i * 3);
  const film = Array.from({ length: n }, (_, i) => px(rgb, i).map((v) => v / 65535) as V3);
  // The faces were boxed by hand; a shot with no box has none big enough to
  // judge. In a box, what can't be skin is left out: hair, a collar, a wall.
  const face = camera(light).map((c, i) => {
    const [x, y] = [i % W, Math.floor(i / W)];
    const [, chroma, hue] = toLch(displayToOklab(c));
    const skin =
      chroma > 0.015 &&
      chroma < 0.18 &&
      (hue < 95 || hue > 350) &&
      Math.abs(luma(c) - 0.515) < 0.435;
    const box = (s.faces ?? []).findIndex(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
    return skin ? box + 1 : 0;
  });
  const faces = (s.faces ?? []).map(([l, t, r, b]) => ({
    ...{ frame: 0, x: l / W, y: t / H, w: (r - l) / W, h: (b - t) / H },
  }));
  return { id, light, film, face: (i) => face[i] ?? 0, faces };
}

const px = (a: ArrayLike<number>, i: number) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]] as V3;

/** Linear light as a video camera records it: Rec.709, a soft knee over 0.8, 8 bits. */
function camera(light: Float32Array, fault = (c: V3): V3 => c): V3[] {
  const knee = (x: number) => {
    const v = Math.max(0, x) ** (1 / 2.4);
    return Math.round(255 * (v < 0.8 ? v : 1 - 0.2 * Math.exp(-(v - 0.8) / 0.2))) / 255;
  };
  return Array.from({ length: W * H }, (_, i) => fault(px(light, i)).map(knee) as V3);
}

// ── The methods ──
const samples = (rgb: V3[]) => ({
  rgb: Float32Array.from(rgb.flat()),
  width: W,
  height: H,
  shots: [0],
});
const LUTS = join(import.meta.dir, "../plugin/skills/color-grade/luts");
const looks = new Map<string, ReturnType<typeof parseCube>>();
for (const name of ["clean", "punchy", "warm-film", "teal-orange", "faded"])
  looks.set(name, parseCube(await Bun.file(join(LUTS, `${name}.cube`)).text()));
const through = (rgb: V3[], g: Partial<Grade>) => {
  const all = { ...GRADE_DEFAULTS, ...g };
  return rgb.map((c) => gradePixel(c, all, looks.get(all.look)));
};
// The checks look at every fifth pixel, but the grade sees the whole picture and its faces, as it does in the engine.
const film =
  (mood: Mood | "off", light?: FilmLight): Method["grade"] =>
  (rgb, _, p, whole = camera(p.light)) => {
    const s = { ...samples(whole), faces: p.faces };
    const { grade } =
      mood === "off"
        ? cameraGrade(s, undefined, 1, light)
        : filmGrade(s, undefined, mood, 1, light);
    return through(rgb, grade);
  };

type Method = {
  is: "good" | "held" | "bad" | "shown";
  /** `rgb` is every fifth pixel of the shot, `film` the same of the finished film, `whole` all of the shot. */
  grade: (rgb: V3[], film: V3[], p: Pair, whole?: V3[]) => V3[];
};
const METHODS: Record<string, Method> = {
  colourist: { is: "good", grade: (_, end) => end },
  ...Object.fromEntries(
    FILM_MOODS.map((mood): [string, Method] => [
      `film ${mood}`,
      { is: mood === "natural" ? "held" : "shown", grade: film(mood) },
    ]),
  ),
  "film off": { is: "shown", grade: film("off") },
  "nothing done": { is: "bad", grade: (rgb) => rgb },
  ...Object.fromEntries(
    [...looks.keys()].map((look): [string, Method] => [
      `look ${look}`,
      { is: "bad", grade: (rgb) => through(rgb, { look: look as Grade["look"] }) },
    ]),
  ),
  oversaturated: { is: "bad", grade: (rgb) => through(rgb, { saturation: 1.8 }) },
  crushed: { is: "bad", grade: (rgb) => through(rgb, { contrast: 1.7 }) },
  "green cast": {
    is: "bad",
    grade: (rgb) => rgb.map(([r, g, b]) => [r * 0.86, Math.min(1, g * 1.08), b * 0.88]),
  },
  sepia: {
    is: "bad",
    grade: (rgb) =>
      through(rgb, { saturation: 0.35, midA: 0.02, midB: 0.05, highB: 0.03, shadowB: 0.03 }),
  },
};

/** Camera faults, done to the light before the camera records it. */
const FAULTS: Record<string, (c: V3) => V3> = {
  "one stop under": ([r, g, b]) => [r / 2, g / 2, b / 2],
  "one stop over": ([r, g, b]) => [r * 2, g * 2, b * 2],
  "too warm": ([r, g, b]) => [r * 1.35, g, b * 0.62],
  "too blue": ([r, g, b]) => [r * 0.75, g, b * 1.4],
  green: ([r, g, b]) => [r * 0.88, g * 1.18, b * 0.88],
  magenta: ([r, g, b]) => [r * 1.12, g * 0.86, b * 1.12],
};

// ── The run ──
const asked = process.argv.slice(2);
const why = asked.includes("--why");
const names = asked.filter((a) => a !== "--why");
const unknown = names.filter((n) => !Object.hasOwn(METHODS, n));
if (unknown.length) {
  console.error(`No method ${unknown.join(", ")}. There's ${Object.keys(METHODS).join("; ")}.`);
  process.exit(2);
}

const pairs: Pair[] = [];
const queue = Object.entries(SHOTS as unknown as Record<string, Shot>);
await Promise.all(
  [1, 2, 3, 4].map(async () => {
    for (let e = queue.shift(); e; e = queue.shift()) pairs.push(await pair(...e));
  }),
);
pairs.sort((a, b) => a.id.localeCompare(b.id));
const thin = <T>(all: T[]) => all.filter((_, i) => i % EVERY === 0);
const pct = (v: number) => `${Math.round(100 * v)}%`;
const wrong: string[] = [];

console.log(`${pairs.length} shots of Tears of Steel, each graded from the picture alone.\n`);
console.log("| Method | Correct | Good | Both | ΔE2000 to the colourist | Fails most on |");
console.log("|---|---|---|---|---|---|");
for (const [name, m] of Object.entries(METHODS)) {
  if (names.length && !names.includes(name)) continue;
  let [correct, good, both, off] = [0, 0, 0, 0];
  const fails = new Map<string, number>();
  for (const p of pairs) {
    const [before, end] = [thin(camera(p.light)), thin(p.film)];
    const after = m.grade(before, end, p);
    const checks = gradeChecks(before, after, (i) => p.face(i * EVERY));
    const [c, g] = [passes(checks, "correct"), passes(checks, "good")];
    correct += +c;
    good += +g;
    both += +(c && g);
    off += apart(after, end);
    for (const k of checks.filter((k) => k.ok === false)) {
      fails.set(k.name, (fails.get(k.name) ?? 0) + 1);
      if (why) console.error(`${name}, ${p.id}: ${k.name}, ${k.measured}`);
    }
  }
  const n = pairs.length;
  const most = [...fails].sort((a, b) => b[1] - a[1]).slice(0, 2);
  console.log(
    `| ${name} | ${pct(correct / n)} | ${pct(good / n)} | ${pct(both / n)} | ${(off / n).toFixed(1)} | ${most.map(([k, v]) => `${k} (${v})`).join(", ")} |`,
  );
  if (m.is === "good" && Math.min(correct, good) / n < 0.85)
    wrong.push(`${name} should pass, and only ${pct(both / n)} of its shots do`);
  if (m.is === "held" && both / n < 0.55)
    wrong.push(`${name} fell to ${pct(both / n)}, under the 55% it's held to`);
  if (m.is === "bad" && both / n > 0.25)
    wrong.push(`${name} should fail, and ${pct(both / n)} of its shots pass`);
}

if (!names.length) {
  const by: Record<string, Method["grade"]> = {
    "as it reads": film("natural"),
    'light "white"': film("natural", "white"),
  };
  console.log("\nHow much of a camera fault each takes out, on a quarter of the shots:\n");
  console.log(`| Fault | ${Object.keys(by).join(" | ")} |\n|---|${"---|".repeat(2)}`);
  const some = pairs.filter((_, i) => i % 4 === 1);
  const methods = Object.values(by).map((grade) => ({
    grade,
    // The clean shot's grade is the same for every fault.
    clean: some.map((p) => grade(thin(camera(p.light)), [], p, camera(p.light))),
  }));
  for (const [fault, bad] of Object.entries(FAULTS)) {
    const mean = methods.map(({ grade, clean }) => {
      const each = some.map((p, i) => {
        const [whole, was] = [camera(p.light, bad), thin(camera(p.light))];
        return recovered(was, thin(whole), (rgb) =>
          rgb === was ? (clean[i] as V3[]) : grade(rgb, [], p, whole),
        );
      });
      return pct(each.reduce((a, b) => a + b) / each.length);
    });
    console.log(`| ${fault} | ${mean.join(" | ")} |`);
  }
  console.log(
    "\nThis is how much nearer the whole picture comes, and a grade's contrast and colour make what's left of a fault count for more. So light \"white\" reads far lower here than the 61 to 95% of a cast it takes off a grey surface, on 40 videos (plugin/skills/color-grade/SKILL.md).",
  );
}
for (const w of wrong) console.error(`\nFAILED: ${w}.`);
process.exit(wrong.length ? 1 : 0);
