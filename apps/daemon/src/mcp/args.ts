// Tool arguments, checked: each throws the message the agent reads.
import type { Area } from "@mockingbird/timeline";

/** A tool's seconds argument: absent stays absent, anything else must be a number. */
export const seconds = (value: unknown) => {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Not a time in seconds: ${value}`);
  return n;
};

/** A number argument from `min` to `max`, or `fallback` when it's absent and has one. */
export const within = (
  value: unknown,
  min: number,
  max: number,
  what: string,
  fallback?: number,
) => {
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  const n = Number(value);
  if (value === null || !Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${what} must be from ${min} to ${max}; got ${JSON.stringify(value)}`);
  }
  return n;
};

/** An array argument's items as objects; anything else is no items. */
export const items = (value: unknown) =>
  (Array.isArray(value) ? value : []).map((v) => (v ?? {}) as Record<string, unknown>);

/** An area argument, inside the picture. */
export function area(value: unknown, what: string): Area {
  const a = (value ?? {}) as Record<string, unknown>;
  const r = {
    x: within(a.x, 0, 1, `${what}.x`),
    y: within(a.y, 0, 1, `${what}.y`),
    w: within(a.w, 0.01, 1, `${what}.w`),
    h: within(a.h, 0.01, 1, `${what}.h`),
  };
  if (r.x + r.w > 1.001 || r.y + r.h > 1.001) throw new Error(`${what} goes past the picture`);
  return r;
}

/** A stretch of the finished video, `from` before `to`. */
export function stretch(a: Record<string, unknown>, what: string) {
  const need = (k: "from" | "to") => {
    const n = seconds(a[k]);
    if (n === undefined) throw new Error(`${what} has no \`${k}\`: give it in seconds`);
    return n;
  };
  const from = need("from");
  const to = need("to");
  if (!(from < to)) throw new Error(`${what} needs from < to, in seconds; got ${from} to ${to}`);
  return { from, to };
}

/** The `captions` argument: SRT text, or absent. */
export const srtText = (value: unknown) => {
  if (value === undefined || typeof value === "string") return value;
  throw new Error(`\`captions\` must be SRT text; got ${JSON.stringify(value)}`);
};

/** A project renders from its own file: any argument it would ignore is an error that names it. */
export function projectOnly(a: Record<string, unknown>) {
  const kept = ["project", "out", "draft", "soundOnly", "sound", "captions"];
  const extra = Object.keys(a).filter((k) => a[k] !== undefined && !kept.includes(k));
  if (extra.length) {
    throw new Error(
      `A project renders its own clips, captions, sounds and frame; change them with \`edit\`, and drop ${extra.map((k) => `\`${k}\``).join(", ")}.`,
    );
  }
}

/** A schema's `from` and `to`, in seconds of `of`. */
export const fromTo = (of: string) => ({
  from: { type: "number", description: `Start, in seconds of ${of}` },
  to: { type: "number", description: `End, in seconds of ${of}` },
});
