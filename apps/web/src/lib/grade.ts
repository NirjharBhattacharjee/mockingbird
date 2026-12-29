import {
  type ColourInfo,
  type ColourReference,
  GRADE_DEFAULTS,
  GRADE_RANGES,
  type Grade,
  type GradeNumber,
  type HandOp,
  type MatchAsk,
  type Matched,
} from "@mockingbird/wire";
import { decimal } from "./hand";
import { upload } from "./transport";

/**
 * The colour tab's plain helpers: what a grade differs from the identity in,
 * the address of a graded still, and how a request for one is made. Ranges
 * and defaults are read from the contract each time, never copied here.
 */

/** What `g` sets away from the identity, which is what the `grade` op sends. */
export function changed(g: Grade): Partial<Grade> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(g)) {
    if (v !== GRADE_DEFAULTS[k as keyof Grade]) out[k] = v;
  }
  return out as Partial<Grade>;
}

/** The `grade` op for clip `id`: what's set, or `null` for a grade back at the identity. */
export function gradeOp(id: string, g: Grade): HandOp {
  const c = changed(g);
  return { op: "grade", id, grade: Object.keys(c).length ? c : null };
}

export const clamp = (k: GradeNumber, v: number) => {
  const r = GRADE_RANGES[k];
  return Math.min(r.max, Math.max(r.min, v));
};

/**
 * What's typed in a colour number field: the number held to the range, or the
 * sentence for why it isn't one. A comma works as the decimal point, as in the
 * timeline's fields (#423).
 */
export function typedNumber(typed: string, min: number, max: number): number | string {
  const n = decimal(typed);
  if (n === undefined || Number.isNaN(n)) {
    return `That isn't a number. Type one from ${min} to ${max}.`;
  }
  return rounded(Math.min(max, Math.max(min, n)), min, max);
}

/**
 * `v` to as many places as its range needs for the finest step, a 2000th of it (#956): one for
 * -100 to 100, five for 0.001 to 0.05.
 */
export const rounded = (v: number, min: number, max: number) => {
  const p = 10 ** Math.max(0, Math.ceil(-Math.log10((max - min) / 2000)));
  return Math.round(v * p) / p;
};

/** A setting rounded to what its range is worth. */
export const round = (k: GradeNumber, v: number) =>
  rounded(v, GRADE_RANGES[k].min, GRADE_RANGES[k].max);

/** Two grades the same setting for setting. */
export const same = (a: Grade, b: Grade) =>
  (Object.keys(GRADE_DEFAULTS) as (keyof Grade)[]).every((k) => a[k] === b[k]);

/**
 * The still route with a grade in it: a clip's still (`Bar.still`, the
 * engine's `GET /api/threads/<id>/still?file=…&t=…`) with `w` and the grade
 * as JSON of what it changes. No `grade` is the frame as shot. `moving` while
 * a control still is: the engine then keeps nothing of it (#891).
 */
export function stillUrl(
  still: string,
  g: Partial<Grade> | undefined,
  w = 640,
  moving = false,
): string {
  const url = new URL(still, location.origin);
  url.searchParams.set("w", String(w));
  if (g && Object.keys(g).length) url.searchParams.set("grade", JSON.stringify(g));
  else url.searchParams.delete("grade");
  if (moving) url.searchParams.set("moving", "1");
  return url.pathname + url.search;
}

/**
 * The moment of clip `c`'s source under the playhead at `time` (timeline
 * seconds), to a tenth of a second (each new moment is a new decode), kept
 * inside the clip: before `to`, or with none, inside its `length`.
 */
export function sourceAt(
  c: { start: number; from?: number; to?: number; speed?: number; length?: number },
  time: number,
): number {
  const from = c.from ?? 0;
  const speed = c.speed ?? 1;
  const t = Math.round((from + (time - c.start) * speed) * 10) / 10;
  const end = c.to ?? (c.length === undefined ? undefined : from + c.length * speed);
  const last = end === undefined ? t : Math.floor((end - 0.05) * 10) / 10;
  return Math.max(from, Math.min(t, last));
}

/** A clip's still (`Bar.still`) of the moment `t` of its source; an address with no `t` stays as it is. */
export function stillAt(still: string, t: number): string {
  if (!/[?&]t=/.test(still)) return still;
  const url = new URL(still, location.origin);
  url.searchParams.set("t", String(t));
  return url.pathname + url.search;
}

/**
 * How a graded still is fetched. The page's fake server (`dev/fake-grade.ts`)
 * swaps `get` for one that tints the canned frame in the page.
 */
export const stills = {
  async get(still: string, g: Partial<Grade> | undefined, w: number, moving = false) {
    const res = await fetch(stillUrl(still, g, w, moving), { credentials: "same-origin" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body?.error ?? `The picture didn't come (${res.status}).`), {
        status: res.status,
      });
    }
    return res.blob();
  },
};

/**
 * Whether a failed still means the clip has no picture to take one from (an
 * audio file, an empty or missing one, not a video): the engine's 404 for no
 * frame, its 400 for a file it won't read, and its 410 for one that's gone.
 * Any other failure may pass.
 */
export const noPicture = (e: unknown) => [400, 404, 410].includes(statusOf(e));

/** Whether it failed because the clip's file can't be found, which the engine names (#909). */
export const isGone = (e: unknown) => statusOf(e) === 410;

const statusOf = (e: unknown) => (e as { status?: number } | undefined)?.status ?? 0;

const WHEELS = ["lift", "gamma", "gain", "offset"] as const;
export type WheelName = (typeof WHEELS)[number];
export { WHEELS };

/** How far a wheel's rim moves each channel from its default: a quarter of its nearer bound. */
export function rim(w: WheelName): number {
  const r = GRADE_RANGES[`${w}R`];
  return Math.min(r.default - r.min, r.max - r.default) / 4;
}

const S3 = Math.sqrt(3);

/** A wheel's puck (x right, y up, the rim at 1) as each channel's move, adding to nothing. */
export function puckToRgb(x: number, y: number): [number, number, number] {
  return [(2 * x) / 3, -x / 3 + y / S3, -x / 3 - y / S3];
}

/** Each channel's move as the puck that makes it; what they share (the master's job) is dropped. */
export function rgbToPuck(r: number, g: number, b: number): [number, number] {
  return [r - (g + b) / 2, (S3 / 2) * (g - b)];
}

/**
 * The settings a wheel's puck at (x, y) makes from `g`. A move `g` has on all
 * three channels together (a brightness move, which the puck can't show) is
 * kept: the puck moves only the colour.
 */
export function wheelAt(w: WheelName, x: number, y: number, g?: Grade): Partial<Grade> {
  const k = rim(w);
  const [dr, dg, db] = puckToRgb(x, y);
  const d = GRADE_RANGES[`${w}R`].default;
  // Rounded, as the channels are: their own rounding would add up over the moves of a drag.
  const shared = g ? round(`${w}R`, (g[`${w}R`] + g[`${w}G`] + g[`${w}B`]) / 3 - d) : 0;
  return {
    [`${w}R`]: round(`${w}R`, clamp(`${w}R`, d + shared + dr * k)),
    [`${w}G`]: round(`${w}G`, clamp(`${w}G`, d + shared + dg * k)),
    [`${w}B`]: round(`${w}B`, clamp(`${w}B`, d + shared + db * k)),
  } as Partial<Grade>;
}

/** Where a wheel's puck sits for `g`. */
export function puckOf(g: Grade, w: WheelName): [number, number] {
  const k = rim(w);
  const d = GRADE_RANGES[`${w}R`].default;
  return rgbToPuck((g[`${w}R`] - d) / k, (g[`${w}G`] - d) / k, (g[`${w}B`] - d) / k);
}

export type Point = [number, number];

/**
 * A curve's points, the two ends included; `""` is the straight line, or for a `flat` one (the
 * secondary curves, where y 0.5 changes nothing) the line across the middle.
 */
export function points(curve: string, flat = false): Point[] {
  const ps = curve
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.split("/").map(Number) as Point);
  if (ps.length >= 2) return ps;
  return flat
    ? [
        [0, 0.5],
        [1, 0.5],
      ]
    : [
        [0, 0],
        [1, 1],
      ];
}

/** Points as the curve's string, `""` for the straight line (the line across the middle if `flat`). */
export function curveText(ps: Point[], flat = false): string {
  const [a, b] = ps;
  const none = flat ? a?.[1] === 0.5 && b?.[1] === 0.5 : a?.[1] === 0 && b?.[1] === 1;
  if (ps.length === 2 && none && a?.[0] === 0 && b?.[0] === 1) return "";
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  return ps.map(([x, y]) => `${n(x)}/${n(y)}`).join(" ");
}

/** `ps` with a point a turn round the circle either side of it (its ends are the same place), so a curve that wraps (hue) has no seam. */
export function wrapped(ps: Point[]): Point[] {
  const second = ps[1] as Point;
  const before = ps[ps.length - 2] as Point;
  return [[before[0] - 1, before[1]], ...ps, [second[0] + 1, second[1]]];
}

/** The curve through `ps` at `x`: a monotone cubic, so it never overshoots between points. */
export function curveAt(ps: Point[], x: number): number {
  const n = ps.length;
  if (x <= (ps[0] as Point)[0]) return (ps[0] as Point)[1];
  if (x >= (ps[n - 1] as Point)[0]) return (ps[n - 1] as Point)[1];
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = ps[i] as Point;
    const [x1, y1] = ps[i + 1] as Point;
    dx.push(x1 - x0);
    m.push((y1 - y0) / (x1 - x0 || 1e-6));
  }
  const t: number[] = [m[0] as number];
  for (let i = 1; i < n - 1; i++) {
    const a = m[i - 1] as number;
    const b = m[i] as number;
    t.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
  }
  t.push(m[n - 2] as number);
  let i = 0;
  while (x > (ps[i + 1] as Point)[0]) i++;
  const h = dx[i] as number;
  const s = (x - (ps[i] as Point)[0]) / h;
  const [y0, y1] = [(ps[i] as Point)[1], (ps[i + 1] as Point)[1]];
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * y0 +
    (s3 - 2 * s2 + s) * h * (t[i] as number) +
    (-2 * s3 + 3 * s2) * y1 +
    (s3 - s2) * h * (t[i + 1] as number)
  );
}

/** The three colour wheels of the zones, each with the two settings its puck moves (Oklab a and b). */
export const ZONE_WHEELS = [
  { name: "Shadows", a: "shadowA", b: "shadowB" },
  { name: "Midtones", a: "midA", b: "midB" },
  { name: "Highlights", a: "highA", b: "highB" },
] as const satisfies readonly { name: string; a: GradeNumber; b: GradeNumber }[];
export type ZoneWheel = (typeof ZONE_WHEELS)[number];

/** How far the rim of a zone wheel is from the middle, in Oklab a and b: the settings' range. */
const ZONE_RIM = GRADE_RANGES.shadowA.max;

/** The settings a zone wheel's puck at (x, y), the rim at 1, makes: a and b directly. */
export function zoneAt(w: ZoneWheel, x: number, y: number): Partial<Grade> {
  return {
    [w.a]: round(w.a, clamp(w.a, x * ZONE_RIM)),
    [w.b]: round(w.b, clamp(w.b, y * ZONE_RIM)),
  };
}

/** Where a zone wheel's puck sits for `g`. */
export const zonePuck = (g: Grade, w: ZoneWheel): [number, number] => [
  g[w.a] / ZONE_RIM,
  g[w.b] / ZONE_RIM,
];

/** Oklab (L 0 to 1, a, b) as sRGB from 0 to 1, clipped: to paint a zone wheel in the colours its puck pushes towards. */
export function oklabRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const [r, g, bl] = lin.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  });
  return [r as number, g as number, bl as number];
}

/** The server's side of the colour tab, as the engine answers it; the fake server swaps it (`dev/fake-grade.ts`). */
export const colour = {
  async info(thread: string): Promise<ColourInfo> {
    return await ask(`/api/threads/${encodeURIComponent(thread)}/colour`);
  },
  /** Sends `file` to the engine and has it kept with the project's references. */
  async reference(thread: string, file: File): Promise<ColourReference> {
    const path = await upload(file);
    return await post(`/api/threads/${encodeURIComponent(thread)}/colour/reference`, { path });
  },
  async match(thread: string, a: MatchAsk): Promise<Matched> {
    return await post(`/api/threads/${encodeURIComponent(thread)}/colour/match`, a);
  },
};

const post = <T>(path: string, body: unknown) =>
  ask<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** One call to the engine. A match's answer can lead with spaces, which keep it from being dropped, and an `error` in it is a refusal. */
async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) {
    throw new Error(body?.error ?? `The workspace didn't answer (${res.status}).`);
  }
  return body as T;
}
