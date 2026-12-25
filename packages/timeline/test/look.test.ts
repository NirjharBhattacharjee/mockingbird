import { describe, expect, test } from "bun:test";
import { check } from "../src/check.ts";
import { apply, outline, type Project } from "../src/index.ts";
import { needsYes } from "../src/look.ts";

describe("look (#262)", () => {
  const empty: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };

  test("set keeps the look, and the outline says whether it's approved", () => {
    const { project } = apply(empty, [{ op: "set", look: { file: "/p/dusk.ts", mood: "calm" } }]);
    expect(project.look).toEqual({ file: "/p/dusk.ts", mood: "calm" });
    expect(outline(project, "p.json")).toContain("look dusk.ts (calm), not approved yet");
    const approved = apply(project, [
      { op: "set", look: { file: "/p/dusk.ts", mood: "calm", approved: true } },
    ]).project;
    expect(outline(approved, "p.json")).toContain("look dusk.ts (calm), approved");
    expect(apply(approved, [{ op: "set", look: null }]).project.look).toBeUndefined();
  });

  test("a misspelt look field is an error", () => {
    expect(() => check({ ...empty, look: { file: "/p/a.ts", aproved: true } })).toThrow(
      "look has no aproved",
    );
  });
});

describe("the yes a final render needs (#264, #964)", () => {
  const base: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  const graphics = { ...base, texts: [{ id: "t1", text: "Hi", from: 0, to: 1 }] };
  const over = (path: string) => ({ ...base, inserts: [{ id: "o", path, from: 0, to: 1 }] });

  test("graphics need one, a plain cut doesn't", () => {
    expect([base, over("/p/broll.mp4")].map(needsYes)).toEqual([false, false]);
    expect([graphics, over("/p/title.html")].map(needsYes)).toEqual([true, true]);
    expect(needsYes({ ...graphics, look: { file: "/p/l.ts", approved: false } })).toBe(true);
  });

  test("a settled look, or the user's yes to the project's graphics, is enough", () => {
    for (const look of [
      { file: "/p/l.ts", approved: true },
      { approved: true },
      { skipped: true },
      { file: "/p/new.ts", by: "user" },
    ] as const)
      expect(needsYes({ ...graphics, look })).toBe(false);
  });

  test("a look needs no file, and the outline says who settled it", () => {
    const said = (look: object) => outline(check({ ...base, look }), "p.json");
    expect(said({ skipped: true, by: "user" })).toContain("look skipped by the user");
    expect(said({ approved: true, by: "user" })).toContain("look approved by the user");
    expect(said({ mood: "calm" })).toContain("look not approved yet");
    // Redrawn after a yes: an agent told "not approved" would ask again (#966).
    expect(said({ mood: "calm", by: "user" })).toContain(
      "look changed since the user's yes, which still counts",
    );
  });
});
