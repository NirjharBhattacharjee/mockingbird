/**
 * The effects catalog (#197): each effect is an entry here, not a tool, so
 * the catalog can grow without a tool description per effect. An entry
 * names its parameters with their ranges and builds the ffmpeg filter that
 * render puts on a clip's picture or sound.
 */
import {
  checkGrade,
  GRADE_ABOUT,
  GRADE_DEFAULTS,
  GRADE_RANGES,
  GRADE_TEXT_DEFAULTS,
  type Grade,
} from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { LOOKS, userLuts } from "../guide.ts";
import { quoted } from "../inspect/probe.ts";

type Param = { min: number; max: number; default: number; about: string };
/** What an effect is put on: the picture's size, and how long it lasts in the finished video. */
/** `speed` is the clip's (default 1): a tracked path's times are the source's, the graph's the output's. */
export type Ctx = {
  width: number;
  height: number;
  length: number;
  fps: number;
  speed?: number;
  /** Keeps an effect's graph labels apart from other clips' and effects' (the grade's finishing has some); stable across runs. */
  tag?: string;
  /** Set for an insert, which has the cut under it: whether its picture is see-through anywhere, so its effects keep that (#887). */
  clear?: boolean;
  /** For an insert: whether its picture is RGB. */
  rgb?: boolean;
};
type Entry = {
  kind: "video" | "audio";
  about: string;
  params: Record<string, Param>;
  /** Paths the effect reads, besides its numbers: a LUT. */
  files?: string[];
  /** Colours it takes as #rrggbb, with their defaults. */
  colors?: Record<string, string>;
  /** Words it takes, with their defaults; `check` says which are allowed. */
  texts?: Record<string, string>;
  /** Checks all its settings at once, instead of one by one; why they're wrong, or undefined. */
  check?: (given: Record<string, unknown>) => string | undefined;
  build: (p: Record<string, number>, strings: Record<string, string>, ctx: Ctx) => string;
  /** What it keeps in memory at once, in bytes, for one that keeps many pictures: render refuses it past what there's room for (#1356). */
  holds?: (ctx: Ctx) => number;
  /** For a picture effect that changes the sound too (reverse). */
  sound?: (p: Record<string, number>) => string;
};

export const DEFAULT_CTX: Ctx = { width: 1920, height: 1080, length: 0, fps: 30 };
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** An effect as a project keeps it: its name and its settings. */
export type Effect = { name: string } & Record<string, unknown>;

export const f = (n: number) => String(Math.round(n * 10000) / 10000);

export const EFFECTS: Record<string, Entry> = {
  grade: {
    kind: "video",
    about:
      'The whole grade (docs/COLOUR.md), in a fixed order: input (the camera\'s log: "rec709", "slog3", "vlog", "clog3", "logc3", "applelog"), exposure, temperature, tint, ASC CDL, lift/gain/gamma/offset (R, G, B and M for master), contrast, highlights/shadows/whites/blacks, curves, shadow/mid/highlight colour wheels, hue and saturation curves, vibrance, density, saturation, a library LUT (lut, lutMix), a look and warp (colours moved to others), all baked into one LUT; then the finishing (grain, halation, bloom, vignette, diffusion, sharpen) as filters. The curves take up to 16 points "x/y" from 0 to 1, x rising, like "0/0 0.5/0.58 1/1". look: "" or clean, punchy, warm-film, teal-orange, faded. lut: "" or a name from color_lut. Anything left out is the identity',
    params: Object.fromEntries(
      Object.entries(GRADE_RANGES).map(([k, r]) => [
        k,
        { ...r, about: GRADE_ABOUT[k as keyof Grade] },
      ]),
    ),
    texts: { ...GRADE_TEXT_DEFAULTS },
    check: (given) => {
      const r = checkGrade(given);
      return r.ok ? undefined : r.error;
    },
    build: (p, s, c) =>
      graded({ ...GRADE_DEFAULTS, ...p, ...s } as Grade, LOOKS, {
        luts: userLuts(),
        width: c.width,
        tag: c.tag,
      }),
  },
  color: {
    kind: "video",
    about: "Exposure, contrast, saturation, gamma and white balance, in one pass",
    params: {
      exposure: { min: -3, max: 3, default: 0, about: "stops; +1 doubles the light" },
      contrast: { min: 0, max: 3, default: 1, about: "1 leaves it" },
      saturation: { min: 0, max: 3, default: 1, about: "0 is black and white" },
      gamma: { min: 0.2, max: 5, default: 1, about: "above 1 lifts the mids" },
      temperature: {
        min: 1000,
        max: 40000,
        default: 6500,
        about: "kelvin the picture is shot at; lower warms a cold picture",
      },
    },
    build: (p) =>
      [
        p.exposure ? `exposure=exposure=${f(p.exposure as number)}` : "",
        p.contrast !== 1 || p.saturation !== 1 || p.gamma !== 1
          ? `eq=contrast=${f(p.contrast as number)}:saturation=${f(p.saturation as number)}:gamma=${f(p.gamma as number)}`
          : "",
        p.temperature !== 6500
          ? `colortemperature=temperature=${Math.round(p.temperature as number)}`
          : "",
      ]
        .filter(Boolean)
        .join(","),
  },
  lut: {
    kind: "video",
    about: "A look from a .cube 3D LUT, at full strength",
    // ponytail: no partial mix; a split and blend need their own graph labels, add if wanted.
    params: {},
    files: ["file"],
    build: (_, files) => `lut3d=file=${quoted(files.file as string)}`,
  },
  vignette: {
    kind: "video",
    about: "Darkens the corners, to pull the eye to the middle",
    params: { amount: { min: 0, max: 1, default: 0.4, about: "0 none, 1 strong" } },
    build: (p) => `vignette=angle=${f((p.amount as number) * (Math.PI / 2.5))}`,
  },
  sharpen: {
    kind: "video",
    about: "Unsharp mask, for soft footage",
    params: { amount: { min: 0, max: 2, default: 0.5, about: "how much" } },
    build: (p) => `unsharp=5:5:${f(p.amount as number)}:5:5:0`,
  },
  blur: {
    kind: "video",
    about: "Gaussian blur over the whole picture",
    params: { radius: { min: 0.5, max: 50, default: 8, about: "pixels" } },
    build: (p) => `gblur=sigma=${f(p.radius as number)}`,
  },
  chromakey: {
    kind: "video",
    about:
      "Keys out a green or blue screen and takes the colour's spill off the edges. Put it on an insert, so the cut shows through where the screen was",
    params: {
      similarity: { min: 0.01, max: 1, default: 0.15, about: "how far from the colour still keys" },
      blend: { min: 0, max: 1, default: 0.05, about: "how soft the key's edge is" },
      spill: { min: 0, max: 1, default: 0.5, about: "how much spill to take off" },
    },
    colors: { color: "#00ff00" },
    build: (p, s) => {
      const hex = (s.color as string).replace("#", "");
      const [, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      const spill = p.spill
        ? `,despill=${(g as number) >= (b as number) ? "type=green:green=-1:blue=0" : "type=blue:green=0:blue=-1"}:mix=${f(p.spill as number)}`
        : "";
      return `format=yuva420p,chromakey=color=0x${hex}:similarity=${f(p.similarity as number)}:blend=${f(p.blend as number)}${spill}`;
    },
  },
  // deshake, not vidstab: Homebrew's ffmpeg 9 has no vidstab.
  stabilize: {
    kind: "video",
    about:
      "Steadies a shaky handheld clip (ffmpeg's deshake), then zooms in 5% by default so the filled-in moving edges stay out of frame; zoom 0 keeps the whole picture and shows those edges",
    params: {
      strength: { min: 0, max: 1, default: 0.5, about: "how far it searches for the shake" },
      zoom: {
        min: 0,
        max: 0.2,
        default: 0.05,
        about: "how much to crop to hide the edges; 0 is no crop",
      },
    },
    build: (p, _, c) => {
      // deshake searches 16, 32, 48 or 64 pixels each way.
      const range = 16 * Math.round(1 + 3 * (p.strength as number));
      const z = p.zoom as number;
      const crop = z
        ? `,crop=${even(c.width * (1 - z))}:${even(c.height * (1 - z))},scale=${c.width}:${c.height}`
        : "";
      return `deshake=rx=${range}:ry=${range}:edge=mirror${crop}`;
    },
  },
  crop: {
    kind: "video",
    about:
      "Cuts edges off, each 0-0.5 of the picture, leaving the rest where it was: on an insert the cut shows through, on a clip they're black",
    params: {
      left: { min: 0, max: 0.5, default: 0, about: "of the width" },
      right: { min: 0, max: 0.5, default: 0, about: "of the width" },
      top: { min: 0, max: 0.5, default: 0, about: "of the height" },
      bottom: { min: 0, max: 0.5, default: 0, about: "of the height" },
    },
    build: (p, _, c) => {
      const [l, r, t, b] = [p.left, p.right, p.top, p.bottom] as number[];
      if (!(l || r || t || b)) return "";
      // The first and the length kept of `size`, on even pixels. pad moves a picture that doesn't
      // fit where it's put, so the two never add up to more than `size` (#889).
      const kept = (size: number, before: number, after: number) => {
        const from = Math.min(2 * Math.round((size * before) / 2), size - 2);
        // An odd pixel is kept, not cut.
        const cut = 2 * Math.ceil((size * after) / 2 - 0.5);
        return [from, Math.max(2, size - from - cut)];
      };
      const [x, w] = kept(c.width, l as number, r as number);
      const [y, h] = kept(c.height, t as number, b as number);
      return `format=yuva420p,crop=${w}:${h}:${x}:${y},pad=${c.width}:${c.height}:${x}:${y}:color=black@0`;
    },
  },
  freeze: {
    kind: "video",
    about:
      "Holds the clip's first frame for its whole length while its sound plays on; split a clip where the freeze should start",
    params: {},
    build: (_, __, c) =>
      `trim=end_frame=1,tpad=stop_mode=clone:stop_duration=${f(c.length)},trim=duration=${f(c.length)}`,
  },
  interpolate: {
    kind: "video",
    about:
      "Smooth slow motion: a slowed clip (speed under 1) gets new in-between frames from the motion instead of repeated ones. Slow to render: 4 s at 720p took 9.5 s. At 4K it takes a computer with 16 GB or more, and it's refused where there isn't the memory",
    params: {},
    // Placed by render before the frame rate is set, not in the effect chain.
    build: () => "",
    holds: ({ width, height }) => width * height * 300,
  },
  reverse: {
    kind: "video",
    about:
      "Plays the clip backwards, picture and sound. Keep it short: the clip is held in memory, and one longer than there's room for is refused. With 16 GB that's about 50 s at 1080p and 8 at 4K",
    params: {},
    build: () => "reverse",
    // Every frame it plays, whole: 1.5 bytes a pixel, and the rows ffmpeg pads.
    holds: ({ width, height, fps, length }) => width * height * 1.6 * fps * length,
    sound: () => "areverse",
  },
  gain: {
    kind: "audio",
    about:
      "Raises or lowers the clip's sound by dB; a project's `level` sets it for each source (#265)",
    params: { db: { min: -30, max: 30, default: 0, about: "dB; +6 is about twice as loud" } },
    build: (p) => (p.db ? `volume=${f(p.db as number)}dB` : ""),
  },
  denoise: {
    kind: "audio",
    about:
      "Takes out steady background noise (hiss, hum, fans). Set floor to the source's noise floor from audio_stats. amount sets the reduction from 12 dB (0) to 40 dB (1)",
    params: {
      amount: { min: 0, max: 1, default: 0.5, about: "0 light, 1 strong" },
      floor: {
        min: -80,
        max: -20,
        default: -40,
        about: "dBFS where the noise sits; audio_stats on the source gives it",
      },
    },
    build: (p) => `afftdn=nr=${f(12 + (p.amount as number) * 28)}:nf=${f(p.floor as number)}:tn=1`,
  },
  highpass: {
    kind: "audio",
    about: "Cuts rumble below a frequency; 80 Hz suits speech",
    params: { frequency: { min: 20, max: 400, default: 80, about: "Hz" } },
    build: (p) => `highpass=f=${Math.round(p.frequency as number)}`,
  },
  compress: {
    kind: "audio",
    about: "Evens out loud and quiet speech",
    params: {
      threshold: { min: -60, max: 0, default: -24, about: "dB where it starts" },
      ratio: { min: 1, max: 20, default: 3, about: "how hard" },
      attack: { min: 0.01, max: 200, default: 10, about: "ms before it clamps down" },
      release: { min: 10, max: 2000, default: 150, about: "ms before it lets go" },
    },
    build: (p) =>
      `acompressor=threshold=${f(10 ** ((p.threshold as number) / 20))}:ratio=${f(p.ratio as number)}:attack=${f(p.attack as number)}:release=${f(p.release as number)}`,
  },
  deess: {
    kind: "audio",
    about: "Softens harsh s and sh sounds",
    params: { amount: { min: 0, max: 1, default: 0.5, about: "how much" } },
    build: (p) => `deesser=i=${f(p.amount as number)}`,
  },
};

/** The catalog as text, for the `effects` tool. */
export function catalog(): string {
  return Object.entries(EFFECTS)
    .map(([name, e]) => {
      const params = Object.entries(e.params).map(
        ([k, p]) => `    ${k}: ${p.min} to ${p.max}, default ${p.default} (${p.about})`,
      );
      const files = (e.files ?? []).map((k) => `    ${k}: an absolute path`);
      const colors = Object.entries(e.colors ?? {}).map(
        ([k, d]) => `    ${k}: a colour like "#00ff00", default ${d}`,
      );
      const texts = Object.entries(e.texts ?? {}).map(
        ([k, d]) => `    ${k}: a string, default ${JSON.stringify(d)}`,
      );
      return [`${name} (${e.kind}): ${e.about}`, ...files, ...colors, ...texts, ...params].join(
        "\n",
      );
    })
    .join("\n")
    .concat(
      '\n\nAny picture effect but interpolate takes mask: { shape: "rect" | "ellipse" | "polygon" | "subject", x, y, w, h (0-1 of the picture, and a rect or ellipse may hang over its edge; a polygon has points: [[x, y], ...]), feather (0-0.5 of the width), invert, end: { x, y, w, h } to move a rect or ellipse there over the clip }, to apply it to that part of the frame only. "subject" is the person in the frame, found per frame by MODNet (`mockingbird models pull modnet` first): with invert, a blur or a grade on everything but them.',
    );
}
