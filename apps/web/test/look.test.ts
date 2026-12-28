import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changes, type Picture } from "../look/compare.ts";
import { movedOn, rejected, settle, type Verdict } from "../look/review.ts";
import { shots } from "../look/shoot.ts";

const plain = (width = 200, height = 100): Picture => ({
  width,
  height,
  rgb: new Uint8Array(width * height * 3).fill(100),
});
const dot = (p: Picture, x: number, y: number, level: number) => {
  p.rgb[(y * p.width + x) * 3] = level;
  return p;
};

test("one pixel a level off is a change, and two far apart are two", () => {
  expect(changes(plain(), plain())).toEqual([]);
  expect(changes(plain(), dot(plain(), 40, 5, 101))).toEqual([{ x: 32, y: 0, w: 32, h: 32 }]);
  const two = dot(dot(plain(), 0, 0, 0), 199, 99, 0);
  expect(changes(plain(), two)).toEqual([
    { x: 0, y: 0, w: 32, h: 32 },
    { x: 192, y: 96, w: 8, h: 4 },
  ]);
  // Squares that touch by a corner are one.
  expect(changes(plain(), dot(dot(plain(), 0, 0, 0), 33, 33, 0))).toEqual([
    { x: 0, y: 0, w: 64, h: 64 },
  ]);
});

test("a video's own small differences don't count, a real one there does", () => {
  const video = [{ x: 32, y: 0, w: 32, h: 32 }];
  expect(changes(plain(), dot(plain(), 40, 5, 106), video)).toEqual([]);
  expect(changes(plain(), dot(plain(), 40, 5, 140), video)).toHaveLength(1);
  expect(changes(plain(), dot(plain(), 70, 5, 106), video)).toHaveLength(1);
});

test("a video a little darker or tinted all over is a change", () => {
  const video = [{ x: 0, y: 0, w: 200, h: 100 }];
  const shifted = (by: (i: number) => number) => {
    const p = plain();
    p.rgb.forEach((v, i) => {
      p.rgb[i] = v + by(i);
    });
    return p;
  };
  expect(
    changes(
      plain(),
      shifted(() => -3),
      video,
    ),
  ).toHaveLength(1);
  expect(
    changes(
      plain(),
      shifted((i) => (i % 3 === 2 ? 3 : 0)),
      video,
    ),
  ).toHaveLength(1);
  // As far each way: only noise.
  expect(
    changes(
      plain(),
      shifted((i) => (i % 2 ? 6 : -6)),
      video,
    ),
  ).toEqual([]);
});

test("a screen of another size is a change all over", () => {
  expect(changes(plain(), plain(200, 120))).toEqual([{ x: 0, y: 0, w: 200, h: 120 }]);
});

test("an answer isn't posted on a PR with a new commit, or one that goes to another branch now", () => {
  const shot = { headRefOid: "abc", baseRefName: "agent/x" };
  expect(movedOn(shot, { ...shot })).toBeUndefined();
  expect(movedOn(shot, { ...shot, headRefOid: "def" })).toContain("newer commit");
  expect(movedOn(shot, { ...shot, baseRefName: "staging" })).toContain("now goes to staging");
});

test("each picture has a name of its own", () => {
  const ids = shots().map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain("colour-390-dark");
});

test("what's posted names the rejected screens only, each note on one line", () => {
  const screen = { fresh: false, width: 1, height: 1, boxes: [] };
  const said = rejected(
    [
      { ...screen, id: "a", name: "Colour, phone, dark" },
      { ...screen, id: "b", name: "Video" },
    ],
    [
      { id: "a", ok: false, note: "Too dark.\n# Not a heading " },
      { id: "b", ok: true, note: "" },
    ],
    "0123456789",
  );
  expect(said).toBe(
    "**Look: changes wanted** on 0123456\n\n- **Colour, phone, dark:** Too dark. # Not a heading",
  );
});

test("a screen approved, then rejected when a failed post is sent again, isn't left approved", async () => {
  const root = mkdtempSync(join(tmpdir(), "look-settle-"));
  const [before, after, approved] = [join(root, "b"), join(root, "a"), join(root, "ok")];
  for (const dir of [before, after]) {
    mkdirSync(dir);
    for (const id of ["x", "y"])
      for (const end of ["png", "json"]) writeFileSync(join(dir, `${id}.${end}`), "[]");
  }
  const posted: string[] = [];
  let offline = true;
  const send = (x: boolean, y: boolean) => {
    const verdicts: Verdict[] = [
      { id: "x", ok: x, note: "Off" },
      { id: "y", ok: y, note: "Off" },
    ];
    return settle({
      ...{ screens: [], verdicts, before, after, approved, head: "abc" },
      status: async (state, said) => void posted.push(`${state}: ${said}`),
      comment: async () => {
        if (offline) throw new Error("offline");
      },
    });
  };
  const kept = () => ["x", "y"].filter((id) => existsSync(join(approved, "after", `${id}.png`)));
  await expect(send(true, false)).rejects.toThrow("offline");
  expect(kept()).toEqual(["x"]);
  offline = false;
  await send(false, true);
  expect(kept()).toEqual(["y"]);
  await send(true, true);
  expect(posted).toEqual([
    "failure: 1 of 2 screens rejected",
    "failure: 1 of 2 screens rejected",
    "success: 2 screens approved",
  ]);
  rmSync(root, { recursive: true });
});
