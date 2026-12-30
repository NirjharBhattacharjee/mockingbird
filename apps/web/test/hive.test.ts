import { expect, test } from "bun:test";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import {
  oklabRgb,
  type Point,
  puckOf,
  puckToRgb,
  WHEELS,
  wheelAt,
  ZONE_WHEELS,
  zoneAt,
  zonePuck,
} from "../src/lib/grade.ts";
import {
  asked,
  CELL,
  CELLS,
  CENTRES,
  COLS,
  colourAt,
  createHive,
  EDGE,
  hexAt,
  reach,
  shown,
} from "../src/lib/hive.ts";

const corner = (degrees: number, r = 1): Point => [
  Math.cos((degrees * Math.PI) / 180) * r,
  Math.sin((degrees * Math.PI) / 180) * r,
];
/** From the top round to the left: red, yellow, green, cyan, blue, magenta. */
const SIX = [90, 150, 210, 270, 330, 30];

test("a puck turns and back, with red at the top", () => {
  // The grade's own puck has red at the right.
  expect(shown(0, [1, 0])).toEqual([0, EDGE]);
  expect(asked(0, [0, EDGE])).toEqual([1, 0]);
  for (let k = 0; k < 7; k++) {
    expect(shown(k, [0, 0])).toEqual([0, 0]);
    expect(asked(k, [0, 0])).toEqual([0, 0]);
    for (const p of [
      [0.3, -0.4],
      [-0.7, 0.1],
      [0.02, 0.6],
    ] as Point[]) {
      const [x, y] = asked(k, shown(k, p));
      expect(x).toBeCloseTo(p[0], 9);
      expect(y).toBeCloseTo(p[1], 9);
    }
  }
});

test("a puck is held to the hexagon, straight in towards the middle", () => {
  for (let d = 0; d < 360; d += 7) {
    const far = corner(d, 3);
    for (const k of [0, 5]) {
      const [u, v] = shown(k, asked(k, far));
      expect(reach(u, v)).toBeCloseTo(EDGE, 9);
      expect(Math.atan2(v, u)).toBeCloseTo(Math.atan2(far[1], far[0]), 9);
    }
  }
  // A corner is as far as the old round wheel went; the middle of a side is less.
  expect(Math.hypot(...asked(0, corner(90, 3)))).toBeCloseTo(1, 9);
  expect(Math.hypot(...asked(0, corner(0, 3)))).toBeCloseTo(Math.sqrt(3) / 2, 9);
});

test("the six corners are red, yellow, green, cyan, blue and magenta, and dragging there adds that", () => {
  const strong = [[0], [0, 1], [1], [1, 2], [2], [0, 2]];
  SIX.forEach((d, n) => {
    const at = corner(d, 0.95);
    for (const light of [false, true]) {
      for (const k of [0, 3, 4, 6]) {
        const c = colourAt(k, ...at, light);
        const [low, high] = [Math.min(...c), Math.max(...c)];
        const on = c.flatMap((v, i) => (v > (low + high) / 2 ? [i] : []));
        expect({ d, k, light, on }).toEqual({ d, k, light, on: strong[n] as number[] });
      }
    }
    const moved = puckToRgb(...asked(0, at));
    expect(moved.flatMap((v, i) => (v > 0.1 ? [i] : []))).toEqual(strong[n] as number[]);
  });
  // A zone's pixel is the very hue its a and b are, all the way round.
  for (let d = 0; d < 360; d += 5) {
    const at = corner(d, 0.95);
    const [a, b] = asked(4, at);
    const r = Math.hypot(a, b);
    const [L, C] = [0.76, 0.12];
    const hue = oklabRgb(L, (a / r) * C, (b / r) * C);
    colourAt(4, ...at).forEach((v, i) => {
      expect(Math.abs(v - (hue[i] as number) * 255)).toBeLessThan(13);
    });
  }
});

test("all seven hexagons are the same pixels, with a gap between them", () => {
  const shape = (k: number) =>
    CELLS.filter((c) => c.k === k)
      .map((c) => `${c.x - (CENTRES[k] as Point)[0]},${c.y - (CENTRES[k] as Point)[1]}`)
      .join(" ");
  expect(shape(0)).toContain("0,0");
  for (let k = 1; k < 7; k++) expect(shape(k)).toBe(shape(0));
  for (const c of CELLS) {
    const next = CELLS.find((o) => o.i === c.i + 1 && c.x < COLS * CELL - CELL);
    if (next) expect(next.k).toBe(c.k);
  }
  const [x, y] = CENTRES[0] as Point;
  expect(hexAt(x, y)).toBe(0);
  expect(hexAt(x + 44, y)).toBe(-1);
  expect(hexAt(x + 48, y)).toBe(1);
});

test("a saved grade shows and isn't changed, and a nudge from it starts where it was", () => {
  const g: Grade = {
    ...GRADE_DEFAULTS,
    ...wheelAt("lift", 0.31, -0.52),
    ...wheelAt("gain", -0.4, 0.2, { ...GRADE_DEFAULTS, gainR: 1.2, gainG: 1.2, gainB: 1.2 }),
    ...zoneAt(ZONE_WHEELS[0], -0.29, 0.32),
  };
  const was = JSON.stringify(g);
  WHEELS.forEach((w, k) => {
    const same = wheelAt(w, ...asked(k, shown(k, puckOf(g, w))), g);
    expect({ ...g, ...same }).toEqual(g);
  });
  ZONE_WHEELS.forEach((w, k) => {
    const same = zoneAt(w, ...asked(k + 4, shown(k + 4, zonePuck(g, w))));
    expect({ ...g, ...same }).toEqual(g);
  });
  // One past the hexagon's side shows at the edge.
  const past = { ...GRADE_DEFAULTS, ...wheelAt("gamma", 0, 1) };
  expect(reach(...shown(1, puckOf(past, "gamma")))).toBeCloseTo(EDGE, 9);
  expect(JSON.stringify(g)).toBe(was);
});

/** Steps until it sleeps, and says how many it took. */
const sleep = (hive: ReturnType<typeof createHive>, from = 0, still = false) => {
  let n = 0;
  while (hive.step(from + (n * 1000) / 60, still))
    if (++n > 2000) throw new Error("it never sleeps");
  return n;
};
const rest = (hive: ReturnType<typeof createHive>) =>
  [hive.out.x, hive.out.y, hive.out.a, hive.out.w].map((a) => [...a]);
/** As a pointer crosses it, drags Lift's puck, lets go and leaves. */
const played = (hive: ReturnType<typeof createHive>, still = false) => {
  const [x, y] = CENTRES[0] as Point;
  for (let n = 0; n < 10; n++) {
    hive.over(x - 30 + n * 3, y);
    hive.step(n * 16, still);
  }
  hive.grab(0, x, y);
  hive.pucks[0] = [0.3, 0.3];
  for (let n = 0; n < 10; n++) hive.step(160 + n * 16, still);
  hive.drop(320);
};

test("it sleeps at once untouched, and after a drag every pixel comes home", () => {
  const hive = createHive();
  expect(sleep(hive)).toBe(0);
  const home = rest(hive);
  expect(home[0]).toEqual(CELLS.map((c) => c.x));
  expect(home[1]).toEqual(CELLS.map((c) => c.y));

  played(hive);
  hive.step(330);
  const moved = hive.out.x.some((x, n) => Math.abs(x - (CELLS[n]?.x ?? 0)) > 2);
  expect(moved).toBe(true);
  hive.leave();
  const took = sleep(hive, 340);
  // The ripple is 0.9 s; it doesn't go on long after.
  expect(took).toBeGreaterThan(40);
  expect(took).toBeLessThan(180);

  // Thrown out and back to neutral, it's as it was before it was touched.
  hive.burst(0, 10_000);
  hive.step(10_000);
  expect(sleep(hive, 10_016)).toBeGreaterThan(20);
  expect(rest(hive)).toEqual(home);
  expect(hive.heat.every((h) => h === 0)).toBe(true);
});

test("it moves by the time that has passed, however long a frame takes", () => {
  /** The ms from a drop to rest, with a frame every `frame` ms. */
  const rests = (frame: number) => {
    const hive = createHive(() => 0.5);
    played(hive);
    hive.leave();
    let now = 320;
    do now += frame;
    while (hive.step(now) && now < 60_000);
    return now - 320;
  };
  const usual = rests(1000 / 60);
  // A slow machine's five frames a second, and a fast screen's seventy-two.
  for (const frame of [200, 1000 / 72]) expect(Math.abs(rests(frame) - usual)).toBeLessThan(250);
});

test("a held pointer that stays where it is lets it sleep", () => {
  const hive = createHive();
  hive.over(...(CENTRES[1] as Point));
  expect(sleep(hive)).toBeGreaterThan(5);
});

test("with reduced motion it only lights: no pixel leaves its place", () => {
  const hive = createHive();
  const home = CELLS.map((c) => [c.x, c.y]);
  const places = () => CELLS.map((_, n) => [hive.out.x[n], hive.out.y[n]]);
  played(hive, true);
  hive.step(330, true);
  expect(places()).toEqual(home);
  expect(hive.heat.some((h) => h > 0)).toBe(true);
  hive.burst(0, 400);
  hive.step(400, true);
  expect(places()).toEqual(home);
  hive.leave();
  sleep(hive, 420, true);
  expect(places()).toEqual(home);
});

test("a pixel under the pointer shies from it", () => {
  const hive = createHive();
  const [x, y] = CENTRES[2] as Point;
  hive.over(x - 3, y);
  sleep(hive);
  const n = CELLS.findIndex((c) => c.x === x && c.y === y);
  // Half of what's left of its reach, five pixels.
  expect(hive.out.x[n]).toBeCloseTo(x + (5 * CELL - 3) / 2, 3);
});
