import {
  GRADE_DEFAULTS,
  GRADE_RANGES,
  type Grade,
  type GradeNumber,
  type HandOp,
} from "@mockingbird/wire";
import { decimal } from "./hand";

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
  return Math.round(Math.min(max, Math.max(min, n)) * 1000) / 1000;
}

/** A setting rounded to what's worth showing: three places, or two for wide ranges. */
export const round = (k: GradeNumber, v: number) => {
  const r = GRADE_RANGES[k];
  const p = r.max - r.min > 20 ? 1 : 1000;
  return Math.round(v * p) / p;
};

/** Two grades the same setting for setting. */
export const same = (a: Grade, b: Grade) =>
  (Object.keys(GRADE_DEFAULTS) as (keyof Grade)[]).every((k) => a[k] === b[k]);

/**
 * The still route with a grade in it: a clip's still (`Bar.still`, the
 * engine's `GET /api/threads/<id>/still?file=…&t=…`) with `w` and the grade
 * as JSON of what it changes. No `grade` is the frame as shot.
 */
export function stillUrl(still: string, g: Partial<Grade> | undefined, w = 640): string {
  const url = new URL(still, location.origin);
  url.searchParams.set("w", String(w));
  if (g && Object.keys(g).length) url.searchParams.set("grade", JSON.stringify(g));
  else url.searchParams.delete("grade");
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
  async get(still: string, g: Partial<Grade> | undefined, w: number, signal?: AbortSignal) {
    const res = await fetch(stillUrl(still, g, w), { credentials: "same-origin", signal });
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
 * frame and its 400 for a file that isn't there. Any other failure may pass.
 */
export const noPicture = (e: unknown) =>
  [400, 404].includes((e as { status?: number } | undefined)?.status ?? 0);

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

/** The settings a wheel's puck at (x, y) makes from `g`. */
export function wheelAt(w: WheelName, x: number, y: number): Partial<Grade> {
  const k = rim(w);
  const [dr, dg, db] = puckToRgb(x, y);
  const d = GRADE_RANGES[`${w}R`].default;
  return {
    [`${w}R`]: round(`${w}R`, clamp(`${w}R`, d + dr * k)),
    [`${w}G`]: round(`${w}G`, clamp(`${w}G`, d + dg * k)),
    [`${w}B`]: round(`${w}B`, clamp(`${w}B`, d + db * k)),
  } as Partial<Grade>;
}

/** Where a wheel's puck sits for `g`. */
export function puckOf(g: Grade, w: WheelName): [number, number] {
  const k = rim(w);
  const d = GRADE_RANGES[`${w}R`].default;
  return rgbToPuck((g[`${w}R`] - d) / k, (g[`${w}G`] - d) / k, (g[`${w}B`] - d) / k);
}

export type Point = [number, number];

/** A curve's points, the two ends included; `""` is the straight line. */
export function points(curve: string): Point[] {
  const ps = curve
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.split("/").map(Number) as Point);
  return ps.length >= 2
    ? ps
    : [
        [0, 0],
        [1, 1],
      ];
}

/** Points as the curve's string, `""` for the straight line. */
export function curveText(ps: Point[]): string {
  const straight = ps.length === 2 && ps.every(([x, y]) => x === y) && ps[0]?.[0] === 0;
  if (straight && ps[1]?.[0] === 1) return "";
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  return ps.map(([x, y]) => `${n(x)}/${n(y)}`).join(" ");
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
