import { expect, test } from "bun:test";
import { apply, check, type Project } from "../src/index.ts";

const project = (): Project =>
  check({
    version: 1,
    clips: [{ id: "c1", path: "talk.mp4", from: 10, to: 16 }],
    texts: [{ id: "t1", text: "Later", clip: "c1", from: 4, to: 5 }],
    inserts: [
      {
        id: "b1",
        path: "t.png",
        clip: "c1",
        from: 2,
        to: 6,
        box: {
          x: 0,
          y: 0,
          w: 0.2,
          h: 0.2,
          path: [
            { at: 0, x: 0, y: 0.5 },
            { at: 4, x: 0.8, y: 0.5 },
          ],
        },
      },
    ],
  });

/** Each trim on its own, as a change by hand is: one apply, one saved version. */
const trim = (p: Project, from: number) => apply(p, [{ op: "trim", id: "c1", from }]).project;

test("trimming a clip's start in and back out gives what's on it back its length (#569)", () => {
  const was = project();
  const cut = trim(was, 14.5);
  // 4.5 s gone: the text is 0.5 s into what was cut, the overlay 2.5 s.
  expect(cut.texts[0]).toMatchObject({ from: 0, to: 0.5, trimmed: 0.5 });
  expect(cut.inserts[0]).toMatchObject({ from: 0, to: 1.5, trimmed: 2.5 });
  // Half way back, then all the way: each lands where it would have with no trim at all.
  const half = trim(cut, 12);
  expect(half.texts[0]).toMatchObject({ from: 2, to: 3 });
  expect(half.texts[0]?.trimmed).toBeUndefined();
  expect(half.inserts[0]).toMatchObject({ from: 0, to: 4 });
  expect(half.inserts[0]?.trimmed).toBeUndefined();
  const back = trim(half, 10);
  expect(back.texts).toEqual(was.texts);
  expect(back.inserts[0]).toMatchObject({ from: 2, to: 6 });
  expect(back.inserts[0]?.trimmed).toBeUndefined();
  // The tracked box starts where it had got to when it came back, and moves as before after.
  expect(back.inserts[0]?.box?.path).toEqual([
    { at: 2.5, x: 0.5, y: 0.5 },
    { at: 4, x: 0.8, y: 0.5 },
  ]);
});

test("a start set anew forgets what a trim hid (#569)", () => {
  const cut = trim(project(), 14.5);
  const set = apply(cut, [{ op: "set", id: "t1", from: 0.2 }]).project;
  expect(set.texts[0]?.trimmed).toBeUndefined();
  expect(trim(set, 10).texts[0]).toMatchObject({ from: 4.7, to: 5 });
});

test("trimmed comes from trims only: add and set refuse it (#569)", () => {
  const p = project();
  expect(() => apply(p, [{ op: "set", id: "t1", trimmed: 3 }])).toThrow(/trimmed/);
  expect(() =>
    apply(p, [{ op: "add", type: "text", text: "Hi", from: 0, to: 1, trimmed: 3 }]),
  ).toThrow(/trimmed/);
  // A project file that has it still reads, as a trim writes it.
  expect(trim(p, 14.5).texts[0]?.trimmed).toBe(0.5);
});
