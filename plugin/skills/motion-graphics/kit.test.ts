// bun test skills/motion-graphics: the kit's timing helpers, which every template leans on.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { GRAIN, PAPER, TAPE } from "./assets.ts";
import { annotations } from "./kit/annotations.ts";
import { atmosphere } from "./kit/atmosphere.ts";
import { cards } from "./kit/cards.ts";
import { core } from "./kit/core.ts";
import { effects } from "./kit/effects.ts";
import { footage } from "./kit/footage.ts";
import { light } from "./kit/light.ts";
import { panels } from "./kit/panels.ts";
import { paperPieces } from "./kit/paper.ts";
import { scene } from "./kit/scene.ts";
import { type } from "./kit/type.ts";
import {
  type CameraMove,
  cameraAt,
  cutPoints,
  expo,
  handheld,
  hash,
  kit,
  move,
  noise,
  type Preset,
  presence,
  project,
  REST,
  sfx,
  shake,
  THEMES,
  type Theme,
  words,
} from "./kit.ts";

/** The builds run from the repo root, as `bun run kit` does: bun writes paths relative to it into the output. */
const ROOT = `${import.meta.dir}/../../..`;

const cues = [
  { start: 0.2, end: 0.5, text: "*So* if you" },
  { start: 0.5, end: 0.9, text: "So *if* you" },
  { start: 0.9, end: 1.4, text: "So if *you*" },
  { start: 2.6, end: 3.0, text: "*escape* the tutorial" },
  { start: 3.0, end: 3.4, text: "escape *the* tutorial" },
  { start: 4.9, end: 5.6, text: "*hell*" },
];

test("words come out of the marked cues with their own times", () => {
  expect(words(cues).map((w) => w.text)).toEqual(["So", "if", "you", "escape", "the", "hell"]);
  expect(words(cues)[3]).toEqual({ text: "escape", start: 2.6, end: 3.0 });
});

test("cut points land on word starts, at least `every` seconds apart", () => {
  expect(cutPoints(cues, 2)).toEqual([2.6, 4.9]);
  expect(cutPoints(cues, 3)).toEqual([3]);
});

test("presence fades in, holds, fades out, and is 0 outside", () => {
  expect(presence(0.9, 1, 3)).toBe(0);
  expect(presence(2, 1, 3)).toBe(1);
  expect(presence(3.1, 1, 3)).toBe(0);
  expect(presence(1.1, 1, 3)).toBeGreaterThan(0);
  expect(presence(1.1, 1, 3)).toBeLessThan(1);
});

test("the curve and the random are fixed functions", () => {
  expect(expo(0)).toBe(0);
  expect(expo(1)).toBe(1);
  expect(expo(0.3)).toBeGreaterThan(0.8);
  expect(hash(7)).toBe(hash(7));
  expect(hash(7)).not.toBe(hash(8));
});

test("kit.js is kit.ts built (`bun run kit` after changing kit.ts)", () => {
  const built = Bun.spawnSync(["bun", "build", `${import.meta.dir}/kit.ts`, "--target=browser"], {
    cwd: ROOT,
    stderr: "pipe",
  });
  expect(built.exitCode).toBe(0);
  const committed = require("node:fs").readFileSync(`${import.meta.dir}/kit.js`, "utf8");
  expect(committed).toBe(built.stdout.toString());
});

/** Every piece a page can draw with. Pages are written against these names, so adding one is a line here. */
const NAMES = `W H u ctx m theme font fit layer fade
  drop rim sweep view backdrop grain vignette bokeh leak scrim flash
  camera pip paper tornFrame tape sticker glitch zoomBlur scribble kinetic
  layout title kicker counter typewriter captions stroke ring arrow highlight reticle spotlight
  glass lowerThird wrap quote wipe chapter checklist progress photo bars`.split(/\s+/);

/** The names kit() gives a page from the core. Everything else comes from a module. */
const CORE = "W H u ctx m theme font fit layer fade".split(" ");

test("the kit has every piece, and no module's piece replaces another's", () => {
  const m = { width: 1080, height: 1920 };
  expect(Object.keys(kit({}, 0, m)).sort()).toEqual([...NAMES].sort());
  // kit() spreads the modules into one object, where a repeated name would win without a word.
  const c = core({}, 0, m, THEMES.night as Theme);
  const lit = light(c);
  const marks = annotations(c);
  const air = atmosphere(c);
  const typed = type(c, lit);
  const modules = [
    lit,
    scene(c),
    air,
    footage(c, lit),
    paperPieces(c, lit),
    effects(c, marks.stroke),
    typed,
    marks,
    panels(c, lit),
    cards(c, lit, air, typed, () => () => {}),
  ];
  const names = modules.flatMap((x) => Object.keys(x));
  // What kit() names itself is the core, and nothing else: a piece defined there again would be a
  // different function from its module's, and Object.keys can't tell them apart.
  const own =
    /^ {2}return \{\n([\s\S]*?)^ {2}\};/m.exec(
      readFileSync(`${import.meta.dir}/kit.ts`, "utf8"),
    )?.[1] ?? "";
  expect([...own.matchAll(/^ {4}(\w+)/gm)].map((x) => x[1] as string)).toEqual(CORE);
  // Each name once, so a repeat, between modules or with the core, fails too.
  expect([...CORE, ...names].sort()).toEqual([...NAMES].sort());
  // And each name is its module's function, by its text: this catches what the regex can't see (a
  // quoted or computed key, a spread, an override above the return, a core name given another
  // value). The regex stays for a plain key that rebuilds a module's function from other inputs:
  // same text, different closure.
  const made: any = kit({}, 0, m);
  for (const [n, f] of modules.flatMap((x) => Object.entries(x)))
    expect(`${n} ${made[n]}`).toBe(`${n} ${f}`);
  for (const n of CORE) if (n in c) expect(`${n} ${made[n]}`).toBe(`${n} ${(c as any)[n]}`);
});

test("the kit finds its assets from the source and from kit.js alike", async () => {
  const { existsSync } = require("node:fs");
  const built = await import(`${import.meta.dir}/kit.js`);
  expect(sfx("whoosh")).toBe(built.sfx("whoosh"));
  expect(existsSync(sfx("whoosh"))).toBe(true);
  for (const url of [GRAIN, PAPER, TAPE]) expect(existsSync(Bun.fileURLToPath(url))).toBe(true);
});

test("styles.js is styles/ built (`bun run styles` after changing a style)", () => {
  const built = Bun.spawnSync(
    ["bun", "build", `${import.meta.dir}/styles/index.ts`, "--target=browser"],
    { cwd: ROOT, stderr: "pipe" },
  );
  expect(built.exitCode).toBe(0);
  const committed = require("node:fs").readFileSync(`${import.meta.dir}/styles.js`, "utf8");
  expect(committed).toBe(built.stdout.toString());
});

// ---- the camera (#274)

const PRESETS: Preset[] = [
  "push-in",
  "dolly",
  "crash-zoom",
  "whip-pan",
  "orbit",
  "handheld",
  "dolly-zoom",
];

test("every preset is at rest until it starts, and settles where it's going", () => {
  for (const preset of PRESETS) {
    const mv: CameraMove = { preset, at: 1, dur: 1.2 };
    expect(move(0.5, mv)).toEqual(REST);
    if (preset === "handheld") continue;
    // Settled: a tenth of a second apart, it has stopped moving.
    const [a, b] = [move(6, mv), move(6.1, mv)];
    for (const k of ["x", "y", "zoom", "roll", "z"] as const) expect(a[k]).toBeCloseTo(b[k], 4);
  }
  // A push-in dollies: the subject grows by 1 / (1 - 0.12 x strength).
  const subject = (cam: ReturnType<typeof move>) => project(0, 0, 0, cam, 1920, 1080).scale;
  expect(subject(move(6, { preset: "push-in", at: 1 }))).toBeCloseTo(1 / 0.88, 3);
  expect(subject(move(6, { preset: "push-in", at: 1, strength: 2 }))).toBeCloseTo(1 / 0.76, 3);
  // A crash zoom overshoots on the way in; a push doesn't.
  const peak = (preset: Preset) =>
    Math.max(
      ...Array.from({ length: 100 }, (_, i) =>
        subject(move(1 + i * 0.03, { preset, at: 1, dur: 1 })),
      ),
    );
  expect(peak("crash-zoom")).toBeGreaterThan(1.46);
  expect(peak("push-in")).toBeLessThan(1 / 0.88 + 1e-3);
});

test("a dolly zoom keeps the subject's size while the background moves away", () => {
  const cam = move(6, { preset: "dolly-zoom", at: 1 });
  expect(project(100, 100, 0, cam, 1920, 1080).scale).toBeCloseTo(1, 6);
  expect(project(100, 100, 1, cam, 1920, 1080).scale).toBeLessThan(
    project(100, 100, 1, REST, 1920, 1080).scale,
  );
});

test("depth: at rest nothing moves; a far layer moves half as much as the subject", () => {
  for (const d of [-0.4, 0, 1, 3]) {
    const p = project(300, 200, d, REST, 1920, 1080);
    expect([p.x, p.y, p.scale]).toEqual([300, 200, 1]);
  }
  const cam = { ...REST, x: 0.1 };
  const near = project(960, 540, 0, cam, 1920, 1080);
  const far = project(960, 540, 1, cam, 1920, 1080);
  expect(near.x).toBeCloseTo(960 - 192, 6);
  expect(far.x).toBeCloseTo(960 - 96, 6);
  // In front of the subject, more.
  expect(960 - project(960, 540, -0.5, cam, 1920, 1080).x).toBeCloseTo(384, 6);
});

test("noise stays inside its amplitude, is smooth, and repeats", () => {
  let worst = 0;
  let jump = 0;
  for (let i = 0; i < 5000; i++) {
    const x = i * 0.013;
    worst = Math.max(worst, Math.abs(noise(x, 3)));
    jump = Math.max(jump, Math.abs(noise(x + 0.013, 3) - noise(x, 3)));
  }
  expect(worst).toBeLessThanOrEqual(1);
  expect(jump).toBeLessThan(0.05);
  expect(noise(1.37, 2)).toBe(noise(1.37, 2));
  for (let i = 0; i < 200; i++) {
    const h = handheld(i * 0.05, 1);
    expect(Math.abs(h.x)).toBeLessThanOrEqual(17);
    expect(Math.abs(h.y)).toBeLessThanOrEqual(13);
  }
});

test("a shake fades out inside its amount and is gone after it", () => {
  for (let i = 0; i <= 50; i++) {
    const k = shake(2 + i * 0.01, 2, { amount: 20 });
    expect(Math.hypot(k.x, k.y)).toBeLessThanOrEqual(
      20 * Math.SQRT2 * (1 - (i * 0.01) / 0.5) ** 2 + 1e-9,
    );
  }
  expect(shake(2.6, 2, { amount: 20 })).toEqual({ x: 0, y: 0, roll: 0 });
  expect(shake(1.9, 2)).toEqual({ x: 0, y: 0, roll: 0 });
  // Not a sine: the same shake at two seeds differs.
  expect(shake(2.1, 2, { seed: 1 }).x).not.toBe(shake(2.1, 2, { seed: 2 }).x);
  expect(cameraAt(2.1, { shakes: [{ at: 2 }] })).toEqual(cameraAt(2.1, { shakes: [{ at: 2 }] }));
});

// ---- what the pieces draw (#888, #939)

type Call = { name: string; args: any[]; alpha: number; op: string; fill: unknown; shadow: number };

/** A canvas context that only writes down what it's asked to draw. A "1" is 5 wide, anything else 10 a grapheme. */
function recorder() {
  const calls: Call[] = [];
  let state: any = { globalAlpha: 1, globalCompositeOperation: "source-over", shadowBlur: 0 };
  const saved: any[] = [];
  const wide = (s: string) =>
    [...new Intl.Segmenter("en").segment(s)].reduce((w, g) => w + (g.segment === "1" ? 5 : 10), 0);
  const known: Record<string, (...a: any[]) => unknown> = {
    save: () => saved.push({ ...state }),
    restore: () => {
      state = saved.pop();
    },
    measureText: (s: string) => ({ width: wide(s) }),
    createLinearGradient: () => ({ addColorStop() {} }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  const ctx: any = new Proxy(
    {},
    {
      get: (_, k: string) =>
        k in known
          ? known[k]
          : k in state
            ? state[k]
            : (...args: any[]) => {
                const { globalAlpha: alpha, globalCompositeOperation: op } = state;
                calls.push({
                  name: k,
                  args,
                  alpha,
                  op,
                  fill: state.fillStyle,
                  shadow: state.shadowBlur,
                });
              },
      set: (_, k: string, v) => {
        state[k] = v;
        return true;
      },
    },
  );
  return { ctx, calls };
}

/** What `piece` draws at `t` on a 1920x1080 kit. */
function drawn(t: number, piece: (k: any) => void, name = "fillText", m: any = {}) {
  const { ctx, calls } = recorder();
  piece(kit(ctx, t, { width: 1920, height: 1080, frame: 0, ...m }));
  return calls.filter((c) => c.name === name);
}

test.each([1, -1])("wipe sweeps in from one side and out of the other (dir %i)", (dir) => {
  // How far the frame reaches either way along the bands' path, which is tilted by 0.35.
  const reach = (1920 * Math.cos(0.35) + 1080 * Math.sin(0.35)) / 2;
  /** The bands as [from, to] in the direction of travel, those that touch the frame. */
  const bands = (t: number) =>
    drawn(t, (k) => k.wipe(1, 1, dir), "fillRect")
      .map(({ args: [x, , w] }) => (dir > 0 ? [x, x + w] : [-x - w, -x]) as [number, number])
      .filter(([a, b]) => b > a && b > -reach && a < reach);
  expect(bands(0.501)).toEqual([]);
  expect(bands(1.499)).toEqual([]);
  // On the way in the front edge is inside the frame at some point, with nothing ahead of it.
  const entering = Array.from({ length: 50 }, (_, i) => bands(0.5 + i * 0.01));
  expect(entering.some((b) => b.length > 0 && b.every(([, to]) => to < 0))).toBe(true);
  // On the way out the back edge is.
  const leaving = Array.from({ length: 50 }, (_, i) => bands(1 + i * 0.01));
  expect(leaving.some((b) => b.length > 0 && b.every(([from]) => from > 0))).toBe(true);
  // Covered whenever it says it is.
  for (let t = 0.955; t < 1.05; t += 0.01)
    expect(bands(t).some(([a, b]) => a <= -reach && b >= reach)).toBe(true);
});
