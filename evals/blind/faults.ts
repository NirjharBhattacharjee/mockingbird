/**
 * How much of a camera fault `color_grade` takes out, left to itself and told
 * (evals/README.md): `bun evals/blind/faults.ts [clips]`. Each clip
 * `eval:blind sheets` fetched is graded as it is and with a fault planted in
 * it, and what's asked is where a grey surface in it ends up both times.
 */
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gradeAll, seeAll } from "../../apps/daemon/src/colour/grade.ts";
import { gradePixel } from "../../packages/grade/src/bake.ts";
import { GRADE_DEFAULTS, type Grade } from "../../packages/grade/src/index.ts";

/** What each does to red, green and blue, in stops of light. */
const FAULTS: Record<string, [number, number, number]> = {
  warm: [0.4, 0, -0.4],
  blue: [-0.35, 0, 0.35],
  green: [-0.09, 0.18, -0.09],
  magenta: [0.085, -0.17, 0.085],
  dark: [-1.3, -1.3, -1.3],
};
const GREYS = [0.35, 0.5, 0.65];
const LIGHTS = ["auto", "white"] as const;

const cache =
  process.env.MOCKINGBIRD_BENCH_COLOUR ?? join(homedir(), ".cache", "mockingbird-bench", "colour");
const dir = join(cache, "blind");
const files = readdirSync(dir)
  .filter((f) => f.endsWith("-0.mkv"))
  .slice(0, Number(process.argv[2] ?? 40));
if (!files.length) throw new Error(`No clips in ${dir}: run \`eval:blind sheets\` first.`);
const shots = files.map((f) => ({ id: f, path: join(dir, f), base: GRADE_DEFAULTS }));
const seen = await seeAll(shots, (id, why) => console.error(`${id}: left out, ${why}`));

/** The light a grey surface has once it's recorded with `fault` and graded, in stops: red, green, blue. */
const greys = (g: Grade, fault: number[]) =>
  GREYS.map((v) => {
    const c = fault.map((s) => Math.min(1, v * 2 ** (s / 2.4))) as [number, number, number];
    return gradePixel(c, { ...g }).map((x) => 2.4 * Math.log2(Math.max(x, 1e-3)));
  });
async function grades(fault: number[], light: (typeof LIGHTS)[number]) {
  const with_ = seen.map((s) => {
    const rgb = Float64Array.from(s.px.rgb, (v, i) =>
      Math.min(1, v * 2 ** ((fault[i % 3] as number) / 2.4)),
    );
    return { ...s, px: { ...s.px, rgb } };
  });
  const all = (await gradeAll(with_, { film: "natural", light })).flatMap((s) => s.shots);
  return new Map(all.map((s) => [s.id, s.grade]));
}

console.log(`${seen.length} clips. How much of a planted fault is gone from a grey surface.\n`);
console.log(`| Fault | ${LIGHTS.map((l) => `\`light: "${l}"\``).join(" | ")} |\n|---|---|---|`);
const clean = await Promise.all(LIGHTS.map((l) => grades([0, 0, 0], l)));
for (const [name, fault] of Object.entries(FAULTS)) {
  const gone: string[] = [];
  for (const [k, light] of LIGHTS.entries()) {
    const now = await grades(fault, light);
    let [got, size] = [0, 0];
    for (const [id, g] of now) {
      const [a, b] = [greys(g, fault), greys(clean[k]?.get(id) as Grade, [0, 0, 0])];
      // What's left of the fault, along the fault.
      for (const [i, x] of a.entries())
        for (const [c, f] of fault.entries()) {
          got += f * ((x[c] as number) - (b[i]?.[c] as number));
          size += f * f;
        }
    }
    gone.push(`${Math.round(100 * (1 - got / size))}%`);
  }
  console.log(`| ${name} | ${gone.join(" | ")} |`);
}
