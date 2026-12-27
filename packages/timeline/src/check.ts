import { captionStyle } from "@mockingbird/captions";
import { fixList } from "./fixes.ts";
import { leads } from "./leads.ts";
import { look } from "./look.ts";
import {
  area,
  bool,
  clean,
  effectList,
  fail,
  fitted,
  maybe,
  moves,
  num,
  obj,
  point,
  str,
  stretch,
  tracked,
} from "./read.ts";
import { fontName, TEXT_SIZE, type Text } from "./text.ts";
import { transcription } from "./transcription.ts";
import type {
  Adjust,
  Captions,
  Clip,
  Ducking,
  Generated,
  Insert,
  Project,
  Sound,
} from "./types.ts";
import { attached, CUE_BREAKS, DUCKING, lengthOf, TRANSITIONS } from "./types.ts";

const CLIP = [
  "id",
  "path",
  "from",
  "to",
  "focus",
  "zoom",
  "fit",
  "background",
  "speed",
  "moves",
  "transition",
  "lead",
  "effects",
];
const TEXT = ["id", "text", "clip", "from", "to", "trimmed", "y", "x", "size", "font"];
const INSERT = ["id", "path", "clip", "from", "to", "trimmed", "box", "blend", "effects", "moves"];
const ADJUST = ["id", "clip", "from", "to", "trimmed", "effects"];
const SOUND = ["id", "path", "generator", "clip", "at", "skip", "volume", "loop", "duck"];
const GENERATED = ["generator", "tempo", "key", "energy", "seed", "length"];
const CAPTIONS = ["draw", "perCue", "lit", "upper", "maxSeconds", "pauseSeconds", "y", "style"];

export function clip(v: unknown, what: string): Clip {
  const o = obj(v, what, CLIP);
  const c: Clip = clean({
    id: str(o.id, `${what}.id`),
    path: str(o.path, `${what}.path`),
    ...stretch(o, what),
    focus: maybe(o.focus, (f) => point(f, `${what}.focus`)),
    zoom: maybe(o.zoom, (z) => num(z, `${what}.zoom`, 1, 4)),
    ...fitted(o, what),
    speed: maybe(o.speed, (n) => num(n, `${what}.speed`, 0.25, 4)),
    moves: maybe(o.moves, (l) => moves(l, what)),
    lead: maybe(o.lead, (n) => num(n, `${what}.lead`, -5, 5)),
    effects: maybe(o.effects, (l) => effectList(l, what)),
    transition: maybe(o.transition, (t) => {
      const r = obj(t, `${what}.transition`, ["type", "duration"]);
      if (!TRANSITIONS.includes(String(r.type))) {
        fail(`${what}.transition.type must be one of ${TRANSITIONS.join(", ")}`);
      }
      return {
        type: String(r.type),
        duration: num(r.duration, `${what}.transition.duration`, 0.04, 5),
      };
    }),
  });
  const length = lengthOf(c);
  let last = 0;
  for (const [i, m] of (c.moves ?? []).entries()) {
    if (!(m.at > last || (i === 0 && m.at >= 0)) || m.at > length + 1e-6) {
      fail(
        `${what}.moves need rising times within the clip's ${length.toFixed(2)} s; moves[${i}] is at ${m.at}`,
      );
    }
    last = m.at;
  }
  return c;
}

export function text(v: unknown, what: string): Text {
  const o = obj(v, what, TEXT);
  return clean({
    id: str(o.id, `${what}.id`),
    text: str(o.text, `${what}.text`),
    clip: maybe(o.clip, (c) => str(c, `${what}.clip`)),
    ...stretch(o, what),
    y: maybe(o.y, (y) => num(y, `${what}.y`, 0, 1)),
    x: maybe(o.x, (x) => num(x, `${what}.x`, 0, 1)),
    size: maybe(o.size, (n) => num(n, `${what}.size`, ...TEXT_SIZE)),
    font: maybe(o.font, (f) => fontName(f, `${what}.font`)),
  });
}

export function insert(v: unknown, what: string): Insert {
  const o = obj(v, what, INSERT);
  return clean({
    id: str(o.id, `${what}.id`),
    path: str(o.path, `${what}.path`),
    clip: maybe(o.clip, (c) => str(c, `${what}.clip`)),
    ...stretch(o, what),
    box: maybe(o.box, (b) => tracked(b, `${what}.box`)),
    blend: maybe(o.blend, (b) => str(b, `${what}.blend`)),
    effects: maybe(o.effects, (l) => effectList(l, what)),
    moves: maybe(o.moves, (l) => moves(l, what)),
  });
}

export function adjust(v: unknown, what: string): Adjust {
  const o = obj(v, what, ADJUST);
  return clean({
    id: str(o.id, `${what}.id`),
    clip: maybe(o.clip, (c) => str(c, `${what}.clip`)),
    ...stretch(o, what),
    effects: effectList(o.effects ?? fail(`${what} needs effects`), what),
  });
}

function energy(v: unknown, what: string): number | [number, number][] {
  if (!Array.isArray(v)) return num(v, what, 0, 1);
  if (!v.length) fail(`${what} needs at least one [seconds, level] point`);
  let last = -1;
  return v.map((pt, i): [number, number] => {
    if (!Array.isArray(pt) || pt.length !== 2) fail(`${what}[${i}] must be [seconds, level]`);
    const at = num(pt[0], `${what}[${i}][0]`, 0, 7200);
    if (at <= last) fail(`${what}'s points must be in time order; ${what}[${i}] isn't`);
    last = at;
    return [at, num(pt[1], `${what}[${i}][1]`, 0, 1)];
  });
}

function generated(v: unknown, what: string): Generated {
  const o = obj(v, what, GENERATED);
  const script = str(o.generator, `${what}.generator`);
  if (!/\.m?js$/i.test(script)) fail(`${what}.generator must be a .js module; got ${script}`);
  return clean({
    generator: script,
    tempo: maybe(o.tempo, (n) => num(n, `${what}.tempo`, 30, 240)),
    key: maybe(o.key, (k) => str(k, `${what}.key`).slice(0, 40)),
    energy: maybe(o.energy, (e) => energy(e, `${what}.energy`)),
    seed: maybe(o.seed, (n) => Math.round(num(n, `${what}.seed`, 0, 2 ** 32 - 1))),
    length: maybe(o.length, (n) => num(n, `${what}.length`, 1, 7200)),
  });
}

export function sound(v: unknown, what: string): Sound {
  const o = obj(v, what, SOUND);
  if ((o.path === undefined) === (o.generator === undefined)) {
    fail(`${what} needs a path or a generator, not both`);
  }
  return clean({
    id: str(o.id, `${what}.id`),
    path: maybe(o.path, (f) => str(f, `${what}.path`)),
    generator: maybe(o.generator, (g) => generated(g, `${what}.generator`)),
    clip: maybe(o.clip, (c) => str(c, `${what}.clip`)),
    at: num(o.at ?? 0, `${what}.at`, 0, Number.MAX_VALUE),
    skip: maybe(o.skip, (n) => num(n, `${what}.skip`, 0, 86400)),
    volume: maybe(o.volume, (n) => num(n, `${what}.volume`, 0, 4)),
    loop: maybe(o.loop, (b) => bool(b, `${what}.loop`)),
    duck: maybe(o.duck, (b) => bool(b, `${what}.duck`)),
  });
}

function captions(v: unknown, what: string): Captions | null {
  if (v === null) return null;
  const o = obj(v, what, CAPTIONS);
  return clean({
    draw: maybe(o.draw, (b) => bool(b, `${what}.draw`)),
    perCue: maybe(o.perCue, (n) => Math.round(num(n, `${what}.perCue`, 1, 8))),
    lit: maybe(o.lit, (b) => bool(b, `${what}.lit`)),
    upper: maybe(o.upper, (b) => bool(b, `${what}.upper`)),
    maxSeconds: maybe(o.maxSeconds, (n) =>
      num(n, `${what}.maxSeconds`, CUE_BREAKS.maxSeconds.min, CUE_BREAKS.maxSeconds.max),
    ),
    pauseSeconds: maybe(o.pauseSeconds, (n) =>
      num(n, `${what}.pauseSeconds`, CUE_BREAKS.pauseSeconds.min, CUE_BREAKS.pauseSeconds.max),
    ),
    y: maybe(o.y, (n) => num(n, `${what}.y`, 0, 1)),
    // Checked here, kept as written, so the project file reads as it was set.
    style: maybe(o.style, (v) => {
      captionStyle(v, `${what}.style`, "any");
      return v as Captions["style"];
    }),
  });
}

/** `true`, or `{ target }` in LUFS (default -16): the project's `level`. */
function level(v: unknown): { target: number } | undefined {
  if (v === false || v === null) return undefined;
  if (v === true) return { target: -16 };
  const o = obj(v, "level", ["target"]);
  return { target: o.target === undefined ? -16 : num(o.target, "level.target", -30, -6) };
}

/** A target in LUFS, in `level`'s range, or "off" (or false): the project's `loudness`. */
function loudness(v: unknown): number | "off" {
  if (v === "off" || v === false) return "off";
  if (typeof v !== "number" || !(v >= -30 && v <= -6)) {
    fail(`loudness must be from -30 to -6 LUFS, or "off"; got ${JSON.stringify(v)}`);
  }
  return v as number;
}

/** Each setting it gives in its range, refused as render's own `ducking` is. */
function ducking(v: unknown): Ducking {
  const o = obj(v, "ducking", Object.keys(DUCKING));
  for (const [k, [min, max]] of Object.entries(DUCKING)) {
    const n = o[k];
    if (n !== undefined && !(typeof n === "number" && n >= min && n <= max)) {
      fail(`ducking.${k} must be from ${min} to ${max}; got ${JSON.stringify(n)}`);
    }
  }
  return clean(o);
}

function size(v: unknown): string {
  const m = /^(\d+)x(\d+)$/.exec(String(v));
  const [w, h] = [Number(m?.[1]), Number(m?.[2])];
  // Even, which yuv420p needs.
  if (!m || w % 2 || h % 2 || w < 16 || h < 16 || w > 8192 || h > 8192) {
    fail(
      `size must be WIDTHxHEIGHT, even, from 16 to 8192, like "1080x1920"; got ${JSON.stringify(v)}`,
    );
  }
  return String(v);
}

export const KINDS = [
  ["clips", clip],
  ["texts", text],
  ["inserts", insert],
  ["audio", sound],
  ["adjust", adjust],
] as const;

/** Each line is one idea: short and few, since every conversation on the video is told them all. */
function tried(v: unknown): string[] {
  if (!Array.isArray(v)) fail("tried must be a list of lines, one for each idea");
  const lines = v as unknown[];
  if (lines.length > 50) fail("tried holds 50 ideas at most: drop the oldest");
  return lines.map((line, i) => {
    const s = str(line, `tried[${i}]`);
    if (s.length > 200 || /[\r\n]/.test(s))
      fail(`tried[${i}] must be one line, 200 letters at most`);
    return s;
  });
}

/** `v` as a project, or an error naming what's wrong in it; `notes` reads an old file (`leads`). */
export function check(v: unknown, notes?: string[]): Project {
  const o = obj(v, "the project", [
    "version",
    "size",
    "fps",
    "split",
    "captions",
    "level",
    "loudness",
    "ducking",
    "look",
    "tried",
    "transcription",
    "words",
    "clips",
    "texts",
    "inserts",
    "audio",
    "adjust",
  ]);
  if (o.version !== 1) fail(`version must be 1; got ${JSON.stringify(o.version)}`);
  const list = (key: string) => {
    const l = o[key] ?? [];
    if (!Array.isArray(l)) fail(`${key} must be a list`);
    return l as unknown[];
  };
  const p: Project = clean({
    version: 1 as const,
    size: maybe(o.size, size),
    fps: maybe(o.fps, (n) => num(n, "fps", 1, 120)),
    split: maybe(o.split, (s) => {
      const t = obj(s, "split", ["top", "bottom"]);
      return { top: area(t.top, "split.top"), bottom: area(t.bottom, "split.bottom") };
    }),
    captions: maybe(o.captions, (c) => captions(c, "captions")),
    level: maybe(o.level, (v) => level(v)),
    loudness: maybe(o.loudness, loudness),
    ducking: maybe(o.ducking, ducking),
    look: maybe(o.look, (l) => look(l, "look")),
    tried: maybe(o.tried, tried),
    transcription: maybe(o.transcription, transcription),
    words: maybe(o.words, fixList),
    clips: list("clips").map((c, i) => clip(c, `clips[${i}]`)),
    texts: list("texts").map((t, i) => text(t, `texts[${i}]`)),
    inserts: list("inserts").map((t, i) => insert(t, `inserts[${i}]`)),
    audio: list("audio").map((t, i) => sound(t, `audio[${i}]`)),
    adjust:
      o.adjust === undefined ? undefined : list("adjust").map((t, i) => adjust(t, `adjust[${i}]`)),
  });
  leads(p, notes);
  // render refuses one too, at the source's rate when the project sets none (#837).
  for (const [i, c] of p.fps && !notes ? p.clips.entries() : []) {
    if (lengthOf(c) + 1e-3 < 1 / (p.fps as number)) {
      fail(
        `clips[${i}] (${c.id}) lasts ${Number(lengthOf(c).toFixed(3))} s, after its speed, less than one frame at ${p.fps} a second. Make it longer or take it out`,
      );
    }
  }
  for (const [i, c] of p.clips.entries()) {
    if (!c.transition) continue;
    const before = p.clips[i - 1];
    if (!before) fail(`clips[0] can't have a transition: nothing comes before it`);
    const d = c.transition.duration;
    if (d >= lengthOf(c) || d >= lengthOf(before as Clip)) {
      fail(`clips[${i}].transition is ${d} s, longer than ${c.id} or the clip before it`);
    }
  }
  // A split is stacked into 1080x1920; a size it can't have would only mislead.
  if (p.split && p.size && p.size !== "1080x1920") {
    fail(`a split always comes out 1080x1920, so size must be that or left out; got ${p.size}`);
  }
  const seen = new Set<string>();
  for (const [key] of KINDS) {
    for (const item of p[key] ?? []) {
      if (seen.has(item.id)) fail(`Two items have the id ${item.id}`);
      seen.add(item.id);
    }
  }
  const clips = new Set(p.clips.map((c) => c.id));
  for (const item of attached(p)) {
    if (item.clip !== undefined && !clips.has(item.clip)) {
      fail(`${item.id} is on clip ${item.clip}, which isn't in clips`);
    }
  }
  return p;
}
