import { expect, test } from "bun:test";
import { checkGrade } from "@mockingbird/wire";
import {
  type Amounts,
  amountsOf,
  drag,
  type Held,
  movesOf,
  nameOf,
  said,
  swatches,
  withList,
} from "../src/lib/moves.ts";

const SKIN = "c48a7e>c58f72";
const one = (text: string) => movesOf(text).list[0] as Held;

test("a move is read as how far its colour goes", () => {
  expect(amountsOf("c48a7e>c48a7e")).toEqual({ hue: 0, saturation: 0, brightness: 0 });
  const skin = amountsOf(SKIN);
  // Towards yellow, with a little more colour and light.
  expect(skin.hue).toBeGreaterThan(5);
  expect(skin.saturation).toBeGreaterThan(0);
  expect(Math.abs(skin.brightness)).toBeLessThan(5);
  // The short way round, across the half turn where an angle goes from 180 to -180.
  expect(amountsOf("00a070>00a090").hue).toBe(19);
  // The same colour whatever its case, with or without a #.
  expect(amountsOf("#C48A7E>#C58F72")).toEqual(skin);
});

test("a grey or black it's moved to has no hue to turn", () => {
  expect(amountsOf("c48a7e>808080")).toMatchObject({ hue: 0, saturation: -100 });
  expect(amountsOf("c48a7e>000000")).toEqual({ hue: 0, saturation: 0, brightness: -100 });
});

test("a drag there and back gives the text it had, each number held on the way", () => {
  for (const text of [SKIN, "#C48A7E>#C58F72", "2040C0>40a0ff", "c48a7e>808080", "ff0000>ff0000"]) {
    const start = one(text);
    for (const k of ["hue", "saturation", "brightness"] as const) {
      let m = start;
      for (let d = 1; d <= 90; d++) m = drag(m, k, start.asked[k] + d);
      for (let d = 90; d >= -50; d--) m = drag(m, k, start.asked[k] + d);
      // The others haven't crept.
      for (const other of ["hue", "saturation", "brightness"] as const)
        if (other !== k) expect(m.asked[other]).toBe(start.asked[other]);
      // A grey can only be turned or saturated further down to a grey.
      if (!text.endsWith("808080")) expect(m.text).not.toBe(text);
      expect(drag(m, k, start.asked[k]).text).toBe(text);
    }
  }
});

test("a move put back to nothing is its colour onto itself", () => {
  let m = one(SKIN);
  for (const k of ["hue", "saturation", "brightness"] as const) m = drag(m, k, 0);
  expect(m.text).toBe("c48a7e>c48a7e");
  expect(said(m)).toEndWith("not changed");
});

test("the text written says what was asked for", () => {
  const m = drag(drag(one("c48a7e>c48a7e"), "hue", 20), "saturation", 30);
  const back = amountsOf(m.text);
  expect(Math.abs(back.hue - 20)).toBeLessThanOrEqual(1);
  expect(Math.abs(back.saturation - 30)).toBeLessThanOrEqual(2);
  expect(Math.abs(back.brightness)).toBeLessThanOrEqual(1);
});

test("what no screen can show isn't claimed", () => {
  const m = drag(one("2040c0>2040c0"), "saturation", 100);
  expect(m.got.saturation).toBeLessThan(100);
  expect(Math.abs(amountsOf(m.text).saturation - m.got.saturation)).toBeLessThanOrEqual(2);
  expect(drag(one("ffe0a0>ffe0a0"), "brightness", 60).got.brightness).toBeLessThan(20);
});

test("every text it writes is a warp the engine takes", () => {
  const ends: [keyof Amounts, number[]][] = [
    ["hue", [-180, -37, 0, 90, 180]],
    ["saturation", [-100, -99, 0, 45, 900]],
    ["brightness", [-100, -99, 0, 45, 900]],
  ];
  for (const from of ["c48a7e", "#080000", "ffff00", "0000FF", "f0f0ff", "123456"]) {
    for (const h of ends[0]?.[1] ?? [])
      for (const c of ends[1]?.[1] ?? [])
        for (const l of ends[2]?.[1] ?? []) {
          const m = drag(
            drag(drag(one(`${from}>c58f72`), "hue", h), "saturation", c),
            "brightness",
            l,
          );
          expect(checkGrade({ warp: m.text })).toMatchObject({ ok: true });
          expect(Object.values(m.got).every(Number.isFinite)).toBe(true);
        }
  }
});

test("only the move that's dragged is written again, and all of them back is the text as it was", () => {
  const moves = movesOf("#C48A7E>#C58F72  2040c0>40a0ff");
  const [skin, blue] = moves.list as [Held, Held];
  const next = withList(moves, [skin, drag(blue, "hue", 0)]);
  expect(next.text).toStartWith("#C48A7E>#C58F72 2040c0>");
  expect(next.text).not.toBe("#C48A7E>#C58F72 2040c0>40a0ff");
  // Held while the grade is still the text they made; the agent's new one is read anew.
  expect(movesOf(next.text, next)).toBe(next);
  expect(movesOf(SKIN, next).list.map((m) => m.was)).toEqual([SKIN]);
  const back = drag(next.list[1] as Held, "hue", blue.asked.hue);
  expect(withList(next, [skin, back]).text).toBe(moves.first);
  expect(withList(moves, [blue]).text).toBe("2040c0>40a0ff");
  expect(withList(moves, []).text).toBe("");
});

test("one put back to nothing is out of the text and still in the list, and drags on from there", () => {
  const start = movesOf(SKIN);
  let m = start.list[0] as Held;
  for (const k of ["hue", "saturation", "brightness"] as const) m = drag(m, k, 0);
  const none = withList(start, [m]);
  expect(none.text).toBe("");
  expect(movesOf("", none).list).toEqual([m]);
  expect(withList(none, [drag(m, "hue", 5)]).text).toMatch(/^c48a7e>[0-9a-f]{6}$/);
});

test("saturation at its end keeps the hue it's turned to", () => {
  const m = drag(one(SKIN), "saturation", -100);
  expect(amountsOf(m.text).hue).toBe(0);
  expect(m.got.hue).toBe(one(SKIN).got.hue);
  expect(drag(m, "saturation", one(SKIN).asked.saturation).text).toBe(SKIN);
});

test("it's said in words", () => {
  expect(nameOf("c48a7e")).toBe("brown");
  expect(nameOf("2040c0")).toBe("blue");
  expect(nameOf("30a040")).toBe("green");
  expect(nameOf("808080")).toBe("grey");
  expect(said(one(SKIN))).toMatch(
    /^brown, turned \d+ degrees towards (orange|yellow), \d+% more saturated/,
  );
  expect(said(one("c48a7e>c47a8e"))).toContain("towards");
  expect(swatches("#C48A7E>c58f72")).toEqual(["#C48A7E", "#c58f72"]);
});
