import { describe, expect, test } from "bun:test";
import { apply, check, compile, framing, outline, type Project } from "../src/index.ts";
import { base } from "./talk.ts";

describe("speed, moves and transitions", () => {
  const moving = (): Project =>
    check({
      version: 1,
      clips: [
        { id: "c1", path: "a.mp4", from: 0, to: 4 },
        {
          id: "c2",
          path: "a.mp4",
          from: 10,
          to: 18,
          speed: 2,
          zoom: 1,
          moves: [
            { at: 2, zoom: 1.5 },
            { at: 4, focus: { x: 0.3, y: 0.5 }, ease: "linear" },
          ],
          transition: { type: "fadeblack", duration: 0.5 },
        },
      ],
      texts: [{ id: "t1", text: "x", clip: "c2", from: 3, to: 3.5 }],
    });

  test("framing eases between moves and holds after the last", () => {
    const c = moving().clips[1] as Parameters<typeof framing>[0];
    expect(framing(c, 0)).toEqual({ focus: { x: 0.5, y: 0.5 }, zoom: 1 });
    // Halfway through a smooth move is halfway; a quarter is less than a quarter.
    expect(framing(c, 1).zoom).toBeCloseTo(1.25);
    expect(framing(c, 0.5).zoom).toBeCloseTo(1 + 0.5 * 0.15625);
    // The linear move to the new focus, half done; the zoom holds.
    expect(framing(c, 3)).toEqual({ focus: { x: 0.4, y: 0.5 }, zoom: 1.5 });
    expect(framing(c, 9)).toEqual({ focus: { x: 0.3, y: 0.5 }, zoom: 1.5 });
  });

  test("a clip twice as fast lasts half as long, and a transition starts it over the clip before", () => {
    const p = moving();
    // c2 is 8 s of source at 2x: 4 s, starting 0.5 s before c1 ends.
    expect(outline(p, "/e.json").split("\n").slice(0, 3)).toEqual([
      "/e.json: size of the first clip's source, 0:07.50",
      "c1  0:00.00-0:04.00  a.mp4 0-4",
      "c2  0:03.50-0:07.50  a.mp4 10-18  fadeblack in 0.5 s  speed 2x  moves 2s zoom 1.5; 4s focus 0.3,0.5",
    ]);
    expect(compile(p, "/").texts[0]).toMatchObject({ from: 6.5, to: 7 });
    expect(compile(p, "/").clips[1]).toMatchObject({ speed: 2, transition: { type: "fadeblack" } });
  });

  test("split and trim keep a fast clip's moves and attachments on the same picture", () => {
    // 14 s of source is 2 s into c2 at 2x: right at the first move.
    const { project } = apply(moving(), [{ op: "split", id: "c2", at: 14 }]);
    const [, first, second] = project.clips;
    expect(first).toMatchObject({ from: 10, to: 14, moves: [{ at: 2, zoom: 1.5 }] });
    expect(first?.transition).toEqual({ type: "fadeblack", duration: 0.5 });
    expect(second).toMatchObject({ from: 14, to: 18, zoom: 1.5 });
    expect(second?.moves).toEqual([{ at: 2, focus: { x: 0.3, y: 0.5 }, ease: "linear" }]);
    expect(second?.transition).toBeUndefined();
    // t1 was 3 s into c2: 1 s into the second half.
    expect(project.texts[0]).toMatchObject({ clip: second?.id, from: 1, to: 1.5 });

    // 2 s of source off the start at 2x is 1 s of the clip: its framing there becomes its start.
    const trimmed = apply(moving(), [{ op: "trim", id: "c2", from: 12 }]).project.clips[1];
    expect(trimmed?.zoom).toBeCloseTo(1.25);
    expect(trimmed?.moves?.map((m) => m.at)).toEqual([1, 3]);
  });

  test("refuses a transition on the first clip, one longer than a clip, an unknown one, and moves out of order", () => {
    const one = (c: object) => () => check({ version: 1, clips: [c] });
    expect(
      one({ id: "c1", path: "a", from: 0, to: 2, transition: { type: "fade", duration: 1 } }),
    ).toThrow("can't have a transition");
    expect(
      one({ id: "c1", path: "a", from: 0, to: 2, transition: { type: "spin", duration: 1 } }),
    ).toThrow("must be one of fade");
    expect(
      one({
        id: "c1",
        path: "a",
        from: 0,
        to: 2,
        moves: [
          { at: 1, zoom: 2 },
          { at: 0.5, zoom: 1 },
        ],
      }),
    ).toThrow("rising times");
    expect(one({ id: "c1", path: "a", from: 0, to: 2, moves: [{ at: 3, zoom: 2 }] })).toThrow(
      "within the clip's 2.00 s",
    );
    expect(() =>
      apply(moving(), [{ op: "set", id: "c2", transition: { type: "fade", duration: 4.5 } }]),
    ).toThrow("longer than c2 or the clip before it");
  });
});

describe("J and L cuts", () => {
  const cuts = () =>
    check({
      version: 1,
      clips: [
        { id: "c1", path: "a.mp4", from: 10, to: 14 },
        { id: "c2", path: "b.mp4", from: 20, to: 24, lead: 0.5 },
        { id: "c3", path: "a.mp4", from: 30, to: 34, speed: 2, lead: -0.5 },
      ],
    });

  test("a lead moves each clip's sound off its picture, in its own source's time", () => {
    const [c1, c2, c3] = compile(cuts(), "/").clips;
    // c2's sound starts 0.5 s early, so c1's stops 0.5 s early.
    expect(c1?.sound).toEqual({ from: 10, to: 13.5 });
    // c3's L cut: c2's sound runs 0.5 s past its picture.
    expect(c2?.sound).toEqual({ from: 19.5, to: 24.5 });
    // c3's starts 0.5 s late, which at 2x is 1 s of its source.
    expect(c3?.sound).toEqual({ from: 31, to: 34 });
    expect(outline(cuts(), "/e.json")).toContain("c2  0:04.00-0:08.00  b.mp4 20-24  J cut 0.5 s");
    expect(outline(cuts(), "/e.json")).toContain("L cut 0.5 s");
  });

  test("a split keeps the lead on the first half, where the cut is", () => {
    const { project } = apply(cuts(), [{ op: "split", id: "c2", at: 22 }]);
    expect(project.clips[1]?.lead).toBe(0.5);
    expect(project.clips[2]?.lead).toBeUndefined();
  });

  test("refuses a lead on the first clip, with a transition, or longer than the clips", () => {
    const two =
      (lead: number, extra = {}) =>
      () =>
        check({
          version: 1,
          clips: [
            { id: "c1", path: "a", from: 0, to: 2 },
            { id: "c2", path: "a", from: 5, to: 7, lead, ...extra },
          ],
        });
    expect(() =>
      check({ version: 1, clips: [{ id: "c1", path: "a", from: 0, to: 2, lead: 1 }] }),
    ).toThrow("can't have a lead");
    expect(two(0.5, { transition: { type: "fade", duration: 0.5 } })).toThrow(
      "a transition and a lead",
    );
    expect(two(2.5)).toThrow("c1's sound would run out");
  });
});

describe("adjustment layers and insert looks (#198)", () => {
  test("an adjust stays on its clip through a split, and compiles to finished-video times", () => {
    const { project } = apply(base(), [
      {
        op: "add",
        type: "adjust",
        clip: "c1",
        from: 4.5,
        to: 5.5,
        effects: [{ name: "color", saturation: 0 }],
      },
      {
        op: "add",
        type: "insert",
        path: "green.mp4",
        clip: "c1",
        from: 1,
        to: 2,
        box: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        effects: [{ name: "chromakey" }],
      },
      { op: "split", id: "c1", at: 14 },
    ]);
    expect(project.adjust).toEqual([
      { id: "j1", clip: "c3", from: 0.5, to: 1.5, effects: [{ name: "color", saturation: 0 }] },
    ]);
    const cut = compile(project, "/p");
    expect(cut.adjust).toEqual([
      { from: 4.5, to: 5.5, effects: [{ name: "color", saturation: 0 }] },
    ]);
    expect(cut.inserts.find((i) => i.box)).toMatchObject({
      from: 1,
      to: 2,
      box: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
      effects: [{ name: "chromakey" }],
    });
    expect(outline(project, "p.json")).toContain("adjust effects color");
    // Removing its clip takes it too.
    expect(apply(project, [{ op: "remove", id: "c3" }]).project.adjust).toEqual([]);
  });

  test("an insert's box takes the path track gives (#200)", () => {
    const box = {
      x: 0,
      y: 0,
      w: 0.2,
      h: 0.1,
      path: [
        { at: 0, x: 0.1, y: 0.2 },
        { at: 1, x: 0.3, y: 0.2 },
      ],
    };
    const { project } = apply(base(), [
      { op: "add", type: "insert", path: "t.png", from: 0, to: 1, box },
    ]);
    expect(project.inserts.find((i) => i.path === "t.png")?.box).toEqual(box);
    const bad = {
      ...box,
      path: [
        { at: 1, x: 0, y: 0 },
        { at: 0, x: 0, y: 0 },
      ],
    };
    expect(() =>
      apply(base(), [{ op: "add", type: "insert", path: "t.png", from: 0, to: 1, box: bad }]),
    ).toThrow("rising");
  });

  test("an adjust needs effects", () => {
    expect(() => apply(base(), [{ op: "add", type: "adjust", from: 0, to: 1 }])).toThrow(
      "needs effects",
    );
  });
});
