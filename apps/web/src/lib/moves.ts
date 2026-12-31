import { oklabRgb } from "./grade";

/**
 * The grade's `warp` as moves a person can drag. Each `from>to` in it is read as three numbers,
 * whole ones since a hex colour holds no finer: how far the hue turns, and how much more or less
 * saturated and bright it gets. All are 0 for no change. Saturation is counted for its light, as
 * the engine does, so making a colour brighter doesn't also fade it.
 */
export type Amounts = {
  /** Degrees round the OkLCh circle: from red towards yellow is +. */
  hue: number;
  /** Per cent: -100 is a grey. */
  saturation: number;
  /** Per cent: -100 is black. */
  brightness: number;
};

/**
 * A move while it's dragged. The numbers asked for are kept beside the text they made: read back
 * from its hex colours they'd be a little off, and each step of a drag would add to that. `was`
 * is the text it was first read from, which its first numbers give back letter for letter.
 */
export type Held = {
  text: string;
  was: string;
  first: Amounts;
  asked: Amounts;
  /** What was asked for, less what no screen can show. */
  got: Amounts;
};

type V3 = [number, number, number];

/** A colour so near grey that its hue is only the rounding of its hex. */
const GREY = 0.01;

const pairs = (warp: string) => warp.match(/\S+/g) ?? [];
const sides = (pair: string) => pair.split(">") as [string, string];

/** A hex colour, `#` or not, as OkLCh: light 0 to 1, colour, hue in degrees. */
function lch(hex: string): V3 {
  const [r, g, b] = (hex.replace("#", "").match(/../g) as string[]).map((h) => {
    const v = Number.parseInt(h, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as V3;
  return polar(lab([r, g, b]));
}

/** Linear light to Oklab, the other way from `oklabRgb`. */
function lab([r, g, b]: V3): V3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const polar = ([L, a, b]: V3): V3 => [L, Math.hypot(a, b), (Math.atan2(b, a) * 180) / Math.PI];
const flat = ([L, C, h]: V3): V3 => {
  const t = (h * Math.PI) / 180;
  return [L, C * Math.cos(t), C * Math.sin(t)];
};

/** An OkLCh colour as six hex digits. */
const hexOf = (c: V3) =>
  oklabRgb(...flat(c))
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

/** Whether a screen can show it: `oklabRgb` clips what it can't, which is then another colour. */
function shows(c: V3) {
  const [L, a, b] = flat(c);
  const back = lab(
    oklabRgb(L, a, b).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as V3,
  );
  return Math.hypot(back[0] - L, back[1] - a, back[2] - b) < 0.002;
}

/** `c` with only as much colour as a screen can show at its light and hue. */
function fit(c: V3): V3 {
  if (shows(c)) return c;
  let [low, high] = [0, c[1]];
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    if (shows([c[0], mid, c[2]])) low = mid;
    else high = mid;
  }
  return [c[0], low, c[2]];
}

/** A whole number, and never -0, which isn't 0 to a slider that asks whether it moved. */
const whole = (v: number) => Math.round(v) || 0;
const same = (a: Amounts, b: Amounts) =>
  a.hue === b.hue && a.saturation === b.saturation && a.brightness === b.brightness;

/** What `from>to` does to its colour. */
export function amountsOf(pair: string): Amounts {
  const [from, to] = sides(pair).map(lch) as [V3, V3];
  const turn = ((((to[2] - from[2]) % 360) + 540) % 360) - 180;
  return {
    hue: to[1] < GREY ? 0 : whole(turn),
    // Black has no colour to compare.
    saturation: to[0] < 0.01 ? 0 : whole((to[1] / to[0] / (from[1] / from[0]) - 1) * 100),
    brightness: whole((to[0] / from[0] - 1) * 100),
  };
}

/** The colour `a` makes of the hex colour `hex`, and how much of `a` it got. */
function made(hex: string, a: Amounts): { to: string; got: Amounts } {
  const [L, C, h] = lch(hex);
  const light = Math.min(1, Math.max(0, L * (1 + a.brightness / 100)));
  const full = (C / L) * Math.max(0, 1 + a.saturation / 100) * light;
  const c = fit([light, full, h + a.hue]);
  return {
    to: hexOf(c),
    got: {
      hue: a.hue,
      saturation: c[1] === full ? a.saturation : whole((c[1] / light / (C / L) - 1) * 100),
      brightness: whole((light / L - 1) * 100),
    },
  };
}

const read = (pair: string): Held => {
  const first = amountsOf(pair);
  return { text: pair, was: pair, first, asked: first, got: first };
};

/**
 * The moves on screen. `text` is the `warp` they make, which leaves out any put back to no change:
 * those are only in `list`, so a drag through 0 doesn't lose one. `first` is the text they were
 * read from, given back as it was once they're all as they were.
 */
export type Moves = { first: string; text: string; list: Held[] };

/** The moves of `warp`: `old` as they are while it's the text they made, else read anew. */
export const movesOf = (warp: string, old?: Moves): Moves =>
  old?.text === warp ? old : { first: warp, text: warp, list: pairs(warp).map(read) };

/** `m` with its moves now `list`. */
export function withList(m: Moves, list: Held[]): Moves {
  const text = list.map((h) => h.text).join(" ");
  if (text === pairs(m.first).join(" ")) return { ...m, text: m.first, list };
  const moving = list.filter((h) => !unmoved(h.text));
  return { ...m, text: moving.map((h) => h.text).join(" "), list };
}

const unmoved = (pair: string) => {
  const [from, to] = sides(pair.toLowerCase().replaceAll("#", ""));
  return from === to;
};

/** `m` with one of its numbers set to `v`. */
export function drag(m: Held, k: keyof Amounts, v: number): Held {
  const asked = { ...m.asked, [k]: whole(v) };
  if (same(asked, m.first)) return { ...m, text: m.was, asked, got: asked };
  const [from, to] = sides(m.was);
  if (same(asked, { hue: 0, saturation: 0, brightness: 0 }))
    return { ...m, text: `${from}>${from}`, asked, got: asked };
  const next = made(from, asked);
  return { ...m, text: `${from}>${to.startsWith("#") ? "#" : ""}${next.to}`, asked, got: next.got };
}

/** A move's two colours, for a style. */
export const swatches = (pair: string) =>
  sides(pair).map((s) => `#${s.replace("#", "")}`) as [string, string];

/** The colours a slider goes through from `min` to `max`, the move's other numbers as they are. */
export function trackOf(m: Held, k: keyof Amounts, min: number, max: number): string {
  const [from] = sides(m.was);
  const stops = Array.from({ length: 9 }, (_, i) => {
    const v = min + ((max - min) * i) / 8;
    return `#${made(from, { ...m.asked, [k]: v }).to}`;
  });
  return `linear-gradient(90deg,${stops.join(",")})`;
}

const HUES: readonly [string, number][] = [
  ["pink", 0],
  ["red", 27],
  ["orange", 58],
  ["yellow", 105],
  ["green", 142],
  ["cyan", 195],
  ["blue", 258],
  ["purple", 305],
];
const round = (h: number) => ((h % 360) + 360) % 360;

/** What a person would call a colour, near enough to tell the moves apart. */
export function nameOf(hex: string): string {
  const [L, C, h] = lch(hex);
  if (C < GREY) return L > 0.95 ? "white" : L < 0.15 ? "black" : "grey";
  const at = round(h);
  // Skin, wood and sand: no one calls these a weak orange.
  if (at > 20 && at < 95 && C < 0.13 && L > 0.3)
    return L > 0.78 ? "beige" : L < 0.5 ? "dark brown" : "brown";
  const off = (to: number) => Math.min(round(at - to), round(to - at));
  const [name] = HUES.reduce((a, b) => (off(b[1]) < off(a[1]) ? b : a));
  return `${L < 0.4 ? "dark " : L > 0.85 ? "light " : ""}${name}`;
}

/** What a move does, in words. */
export function said(m: Held): string {
  const { hue, saturation, brightness } = m.got;
  const from = swatches(m.text)[0];
  const at = lch(from)[2];
  // The next hue the way it turns, past the one it's at.
  const way = [...HUES].sort(
    ([, a], [, b]) => round((a - at) * Math.sign(hue)) - round((b - at) * Math.sign(hue)),
  );
  const next = way.find(([, h]) => round((h - at) * Math.sign(hue)) > 15) ?? way[0];
  const does = [
    hue && `turned ${Math.abs(hue)} degrees towards ${next?.[0]}`,
    saturation && `${Math.abs(saturation)}% ${saturation > 0 ? "more" : "less"} saturated`,
    brightness && `${Math.abs(brightness)}% ${brightness > 0 ? "brighter" : "darker"}`,
  ].filter(Boolean);
  return `${nameOf(from)}, ${does.join(", ") || "not changed"}`;
}
