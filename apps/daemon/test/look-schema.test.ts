import { expect, test } from "bun:test";
import { boardFrom, LOOK_INPUT } from "../src/motion/motion.schema.ts";

test("the look tool's schema says the board's limits that its check holds it to (#420)", () => {
  // Said up front, an agent needn't learn them from a refused board.
  const { title, points, stat } = LOOK_INPUT.properties.board.properties;
  expect([title.maxLength, points.items.maxLength, stat.properties.unit.maxLength]).toEqual([
    60, 24, 4,
  ]);
  expect(() => boardFrom({ title: "x".repeat(61) })).toThrow("keep it to 60");
  expect(() => boardFrom({ points: ["x".repeat(25)] })).toThrow("keep it to 24");
  expect(() => boardFrom({ stat: { value: 5, unit: "times" } })).toThrow("keep it to 4");
});
