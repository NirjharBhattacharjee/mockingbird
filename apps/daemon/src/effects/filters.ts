import { UnknownField } from "@mockingbird/timeline";
import { gradedAs, TO_709 } from "../inspect/matrix.ts";
import { type Ctx, DEFAULT_CTX, EFFECTS, type Effect } from "./catalog.ts";
import { clearSteps, FROM_RGB, FROM_SOLID_RGB, laidIn } from "./clear.ts";
import { checkMask, type Mask, maskSteps } from "./masks.ts";

/** `effects`, checked against the catalog: each one's numbers in range, its files given. */
export function checkEffects(effects: unknown, what: string): Effect[] {
  if (effects === undefined) return [];
  if (!Array.isArray(effects)) throw new Error(`${what} must be a list of { name, ... }`);
  return effects.map((e, i) => {
    const at = `${what}[${i}]`;
    if (typeof e !== "object" || e === null) throw new Error(`${at} must be an object`);
    const { name, ...given } = e as Record<string, unknown>;
    const entry = EFFECTS[String(name)];
    if (!entry) {
      throw new Error(`${at}.name must be one of ${Object.keys(EFFECTS).join(", ")}; got ${name}`);
    }
    if (entry.check) {
      const { mask, ...settings } = given;
      const why = entry.check(settings);
      if (why) throw new Error(`${at}: ${why}`);
      if (mask !== undefined) checkMask(mask, `${at}.mask`);
      return { name: String(name), ...given };
    }
    for (const [key, value] of Object.entries(given)) {
      if (key === "mask") {
        if (entry.kind !== "video") throw new Error(`${at}: only a picture effect takes a mask`);
        // Its new frames are made for the whole clip before any effect runs (#257).
        if (name === "interpolate")
          throw new Error(`${at}: interpolate makes the whole clip's frames; it takes no mask`);
        checkMask(value, `${at}.mask`);
        continue;
      }
      if (entry.colors && key in entry.colors) {
        if (typeof value !== "string" || !/^#?[0-9a-f]{6}$/i.test(value)) {
          throw new Error(
            `${at}.${key} must be a colour like "#00ff00"; got ${JSON.stringify(value)}`,
          );
        }
        continue;
      }
      if (entry.files?.includes(key)) {
        if (typeof value !== "string" || !value) throw new Error(`${at}.${key} must be a path`);
        continue;
      }
      const p = entry.params[key];
      if (!p) {
        const known = [
          ...Object.keys(entry.params),
          ...(entry.files ?? []),
          ...Object.keys(entry.colors ?? {}),
          ...(entry.kind === "video" && name !== "interpolate" ? ["mask"] : []),
        ].join(", ");
        throw new UnknownField(`${at}: ${name} has no ${key}; it takes ${known}`);
      }
      const n = Number(value);
      if (typeof value !== "number" || !Number.isFinite(n) || n < p.min || n > p.max) {
        throw new Error(
          `${at}.${key} must be from ${p.min} to ${p.max}; got ${JSON.stringify(value)}`,
        );
      }
    }
    for (const file of entry.files ?? []) {
      if (given[file] === undefined) throw new Error(`${at}: ${name} needs ${file}`);
    }
    return { name: String(name), ...given };
  });
}

/**
 * One effect's filter for its picture or sound, and for the sound too if it changes both.
 * `tag` is this effect's own, for the graph labels its filter makes.
 */
function built(
  { name, ...given }: Effect,
  ctx: Ctx,
  tag: string,
): { kind: "video" | "audio"; filter: string; sound: string } | undefined {
  const entry = EFFECTS[name];
  if (!entry) return undefined;
  const numbers: Record<string, number> = {};
  for (const [key, p] of Object.entries(entry.params)) {
    numbers[key] = typeof given[key] === "number" ? (given[key] as number) : p.default;
  }
  const strings: Record<string, string> = {
    ...entry.colors,
    ...entry.texts,
    ...Object.fromEntries(
      [
        ...(entry.files ?? []),
        ...Object.keys(entry.colors ?? {}),
        ...Object.keys(entry.texts ?? {}),
      ]
        .filter((k) => given[k] !== undefined)
        .map((k) => [k, String(given[k])]),
    ),
  };
  return {
    kind: entry.kind,
    filter: entry.build(numbers, strings, { ...ctx, tag }),
    sound: entry.sound?.(numbers) ?? "",
  };
}

/**
 * A clip's effects as filter chains for its picture and its sound ("" for
 * none). Masked picture effects are left to pictureSteps, which needs a graph.
 */
export function effectFilters(
  effects: Effect[] = [],
  ctx: Ctx = DEFAULT_CTX,
): { video: string; audio: string } {
  const chains = { video: [] as string[], audio: [] as string[] };
  for (const [i, e] of effects.entries()) {
    const b = built(e, ctx, `${ctx.tag ?? "e"}g${i}`);
    if (!b) continue;
    if (b.filter && !e.mask) chains[b.kind].push(b.filter);
    if (b.sound) chains.audio.push(b.sound);
  }
  return { video: chains.video.join(","), audio: chains.audio.join(",") };
}

/** The filters effects are made of that take no RGB. */
const NO_RGB = /(^|,)(eq|unsharp|deshake)=/;

const isGrade = (e?: Effect) => e?.name === "grade";

/** What layer `i` starts with, if it reads by the tag and one before it took the picture for log: that one was laid back in the clip's own matrix. */
export const overLog = (layers: { effects?: Effect[] }[], i: number) =>
  gradedAs(layers[i]?.effects) === "tag" &&
  layers.slice(0, i).some((l) => gradedAs(l.effects) === "log")
    ? `,${TO_709}`
    : "";

/** Whether any of `effects` is masked, so the picture needs pictureSteps' graph. */
export const masked = (effects: Effect[] = []) => effects.some((e) => e.mask);

/**
 * `mask` for just as long as `picture` lasts. It's drawn for its whole place in the cut, and an
 * insert's file can end sooner: ffmpeg then held the file's last frame until the mask ended
 * (#1071). As the picture's transparency the mask ends with it, and comes out as it went in.
 */
const lasting = (mask: string, picture: string, to: string, l: (name: string) => string) => [
  `${mask}tpad=stop=-1:stop_mode=clone,format=gray${l("u")}`,
  // `scale` lets the picture keep its own format where it's split.
  `${picture}scale,format=yuva420p${l("v")}`,
  `${l("v")}${l("u")}alphamerge=repeatlast=0,format=yuva420p,alphaextract,format=gray${to}`,
];

/**
 * The picture effects from `input` to `output` as graph steps; each masked
 * one is split off, put through its effect, given the mask as its alpha and
 * laid back over the picture. `tag` keeps the labels apart between clips.
 * An insert's see-through area (`ctx.clear`, or made here by a key or a crop)
 * is kept through every effect after it (clear.ts, #887).
 */
export function pictureSteps(
  effects: Effect[],
  input: string,
  output: string,
  ctx: Ctx,
  tag: string,
): string[] {
  const steps: string[] = [];
  let at = input;
  let chain: string[] = [];
  let clear = !!ctx.clear;
  let rgb = !!ctx.rgb;
  const flush = (to: string) => {
    steps.push(`${at}${chain.join(",") || "null"}${to}`);
    at = to;
    chain = [];
  };
  const all = effects.map((e, n) => built(e, ctx, `${tag}g${n}`));
  // ffmpeg makes a solid RGB picture YUV for a mask, or a filter that takes no RGB, and in BT.601,
  // which a grade after it reads as BT.709 (#1080). A plain grade first takes it as it is.
  const turns = effects.findIndex(
    (e, n) => e.mask || isGrade(e) || NO_RGB.test(all[n]?.filter ?? ""),
  );
  const plain = isGrade(effects[turns]) && !effects[turns]?.mask;
  const early = turns >= 0 && !plain && effects.slice(turns).some(isGrade);
  effects.forEach((e, n) => {
    const b = all[n];
    if (!b?.filter || b.kind !== "video") return;
    const l = (s: string) => `[${tag}${s}${n}]`;
    const was = clear;
    // A clip or a layer has nothing under it to show, so only an insert's is kept.
    clear ||= ctx.clear !== undefined && (e.name === "chromakey" || e.name === "crop");
    // Once, and after a key: chromakey looks for its colour in BT.601.
    if (rgb && e.name !== "chromakey" && (was || early)) {
      chain.push(was ? FROM_RGB : FROM_SOLID_RGB);
      rgb = false;
    }
    // Said again where it's split for a mask: left to itself, ffmpeg takes a BT.601 clip's matrix
    // for it, from under or beside it. A grade before it leaves an RGB picture BT.709 YUV.
    const yuv = !rgb || effects.slice(0, n).some(isGrade);
    if (gradedAs([e]) === "tag" && yuv && e.mask) chain.push(TO_709);
    if (!e.mask) {
      if (!was) {
        chain.push(b.filter);
        return;
      }
      flush(l("p"));
      steps.push(...clearSteps(e.name, b.filter, at, l("o"), ctx.width, l));
      at = l("o");
      return;
    }
    flush(l("p"));
    if (clear) {
      steps.push(
        `${at}split=3${l("k")}${l("e")}${l("t")}`,
        ...maskSteps(e.mask as Mask, ctx, l("n"), `${tag}q${n}`),
        ...lasting(l("n"), l("t"), l("m"), l),
        ...(was
          ? clearSteps(e.name, b.filter, l("e"), l("f"), ctx.width, l)
          : [`${l("e")}${b.filter}${l("f")}`]),
        ...laidIn(l("k"), l("f"), l("m"), l("o"), l),
      );
      at = l("o");
      return;
    }
    steps.push(
      `${at}split=3${l("k")}${l("e")}${l("t")}`,
      // A letter between tag and index, as l() has: clip 1's effect 10 and clip 11's effect 0 differ.
      ...maskSteps(e.mask as Mask, ctx, l("n"), `${tag}q${n}`),
      ...lasting(l("n"), l("t"), l("m"), l),
      `${l("e")}${b.filter},format=yuva420p${l("f")}`,
      `${l("f")}${l("m")}alphamerge${l("x")}`,
      `${l("k")}${l("x")}overlay=format=auto${l("o")}`,
    );
    at = l("o");
  });
  flush(output);
  return steps;
}
