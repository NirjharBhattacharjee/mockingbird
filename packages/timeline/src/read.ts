import type { Area, Effects, Insert, Move, Point } from "./types.ts";

export type Obj = Record<string, unknown>;

export const fail = (message: string): never => {
  throw new Error(message);
};

/** A field nothing here knows: a typo, or one a newer mockingbird writes. */
export class UnknownField extends Error {}

/** What follows an unknown field's refusal in a project (#1160). */
export const NEWER =
  "If a newer mockingbird made this project, update this one: `brew upgrade mockingbird`, or run the install command again.";

/** `v` as an object with only `keys`, so a misspelt field is an error, not ignored. */
export function obj(v: unknown, what: string, keys: string[]): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(`${what} must be an object`);
  const extra = Object.keys(v as Obj).filter((k) => !keys.includes(k));
  if (extra.length) {
    throw new UnknownField(`${what} has no ${extra.join(", ")}; it takes ${keys.join(", ")}`);
  }
  return v as Obj;
}

export function num(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    fail(`${what} must be a number from ${min} to ${max}; got ${JSON.stringify(v)}`);
  }
  return v as number;
}

export const maybe = <T>(v: unknown, read: (v: unknown) => T): T | undefined =>
  v === undefined ? undefined : read(v);

export function str(v: unknown, what: string): string {
  if (typeof v !== "string" || !v) fail(`${what} must be a string`);
  return v as string;
}

export function bool(v: unknown, what: string): boolean {
  if (typeof v !== "boolean") fail(`${what} must be true or false`);
  return v as boolean;
}

/** Drops absent fields, so a file keeps only what was set. */
export const clean = <T extends Obj>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export function stretch(o: Obj, what: string) {
  const from = num(o.from, `${what}.from`, 0, Number.MAX_VALUE);
  const to = num(o.to, `${what}.to`, 0, Number.MAX_VALUE);
  if (!(from < to)) fail(`${what} needs from < to; got ${from} and ${to}`);
  return { from, to, trimmed: maybe(o.trimmed, (n) => num(n, `${what}.trimmed`, 0, 86400)) };
}

export function area(v: unknown, what: string): Area {
  const o = obj(v, what, ["x", "y", "w", "h"]);
  const a = {
    x: num(o.x, `${what}.x`, 0, 1),
    y: num(o.y, `${what}.y`, 0, 1),
    w: num(o.w, `${what}.w`, 0.01, 1),
    h: num(o.h, `${what}.h`, 0.01, 1),
  };
  if (a.x + a.w > 1.001 || a.y + a.h > 1.001) fail(`${what} goes past the picture`);
  return a;
}

/** An insert's box: an area, and the `path` `track` gives to follow a subject. */
export function tracked(v: unknown, what: string): NonNullable<Insert["box"]> {
  const { path, ...rest } = obj(v, what, ["x", "y", "w", "h", "path"]);
  const box = area(rest, what);
  if (path === undefined) return box;
  if (!Array.isArray(path) || !path.length) fail(`${what}.path must be a list of { at, x, y }`);
  let last = -1;
  const points = (path as unknown[]).map((p, i) => {
    const o = obj(p, `${what}.path[${i}]`, ["at", "x", "y"]);
    const at = num(o.at, `${what}.path[${i}].at`, 0, 86400);
    if (!(at > last)) fail(`${what}.path[${i}].at must be rising`);
    last = at;
    return {
      at,
      x: num(o.x, `${what}.path[${i}].x`, -1, 2),
      y: num(o.y, `${what}.path[${i}].y`, -1, 2),
    };
  });
  return { ...box, path: points };
}

export function point(v: unknown, what: string): Point {
  const p = obj(v, what, ["x", "y"]);
  return { x: num(p.x, `${what}.x`, 0, 1), y: num(p.y, `${what}.y`, 0, 1) };
}

/** A clip's `fit` and the `background` round its picture (#977), for the project and `render` alike. */
export function fitted(o: { fit?: unknown; background?: unknown }, what: string) {
  if (o.fit !== undefined && o.fit !== "contain") {
    fail(`${what}.fit must be "contain"; got ${JSON.stringify(o.fit)}`);
  }
  const { background: b } = o;
  if (b !== undefined && !(typeof b === "string" && /^#[0-9a-f]{6}$/i.test(b))) {
    fail(`${what}.background must be a colour like "#101010"; got ${JSON.stringify(b)}`);
  }
  if (b !== undefined && o.fit === undefined) fail(`${what}.background needs fit: "contain"`);
  return clean({ fit: o.fit as "contain" | undefined, background: b as string | undefined });
}

export function moves(l: unknown, what: string): Move[] {
  if (!Array.isArray(l)) fail(`${what}.moves must be a list`);
  return (l as unknown[]).map((m, i) => {
    const at = `${what}.moves[${i}]`;
    const r = obj(m, at, ["at", "focus", "zoom", "ease"]);
    if (r.focus === undefined && r.zoom === undefined) fail(`${at} needs a focus or a zoom`);
    if (r.ease !== undefined && r.ease !== "linear" && r.ease !== "smooth") {
      fail(`${at}.ease must be "linear" or "smooth"`);
    }
    return clean({
      at: num(r.at, `${at}.at`, 0, Number.MAX_VALUE),
      focus: maybe(r.focus, (f) => point(f, `${at}.focus`)),
      zoom: maybe(r.zoom, (z) => num(z, `${at}.zoom`, 1, 4)),
      ease: r.ease as Move["ease"],
    });
  });
}

/** Effects by name; the engine checks each against its catalog when it renders. */
export function effectList(l: unknown, what: string): Effects {
  if (!Array.isArray(l)) fail(`${what}.effects must be a list of { name, ... }`);
  return (l as unknown[]).map((e, i) => {
    if (typeof e !== "object" || e === null || typeof (e as Obj).name !== "string") {
      fail(`${what}.effects[${i}] needs a name`);
    }
    return e as { name: string } & Obj;
  });
}
