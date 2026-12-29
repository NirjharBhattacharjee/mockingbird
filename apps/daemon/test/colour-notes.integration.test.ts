import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { colourNotesTools } from "../src/colour/notes/tools.ts";
import { colourTools } from "../src/colour/tools.ts";
import { colorRead, footageIn } from "./colour-read-setup.ts";

setDefaultTimeout(120_000);

/** The colour notes in the replies about real footage, and a grade liked off a clip `color_grade` made. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("color_notes (integration)", () => {
  const f = footageIn("mb-notes-");
  const home = join(f.dir, "home");
  const saved = process.env.MOCKINGBIRD_HOME;
  let room = "";
  beforeAll(() => {
    process.env.MOCKINGBIRD_HOME = home;
    room = f.film(
      "room.mp4",
      "gradients=s=640x360:c0=0x181818:c1=0xE8E8E8:x0=0:y0=0:x1=639:y1=359:speed=0.00001:seed=1",
      "noise=alls=8:allf=t",
    );
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    f.done();
  });
  const fresh = () => {
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home);
  };
  const run = (name: string, args: object) =>
    [...colourTools, ...colourNotesTools]
      .find((t) => t.name === name)
      ?.run(args as never) as Promise<string>;
  const project = (name: string) => f.project(name, [{ path: room }, { path: room }]);
  /** A reply without the folder its pictures are in, which is a new one each time. */
  const steady = (text: string) => text.replace(/\/\S+?(?=\/?[\w-]+\.jpg|\s|"|$)/g, "<folder>");

  test("notes add their own lines to the two whole-project replies, and nothing to any other", async () => {
    fresh();
    const file = project("whole");
    const things = [{ name: "wall", clip: "c1", x: 0.6, y: 0.6 }];
    const calls = {
      whole: async () => (await colorRead({ project: file })).text,
      clips: async () => (await colorRead({ project: file, clips: ["c1"] })).text,
      things: async () => (await colorRead({ project: file, things })).text,
      grade: () => run("color_grade", { project: file }),
      some: () => run("color_grade", { project: file, clips: ["c1"] }),
      places: () => run("color_grade", { project: file, places: [{ clips: ["c1", "c2"] }] }),
      white: () => run("color_grade", { project: file, white: { clip: "c1", x: 0.6, y: 0.6 } }),
    };
    const all = async () => {
      const start = readFileSync(file, "utf8");
      const out: Record<string, string> = {};
      for (const [name, call] of Object.entries(calls)) {
        writeFileSync(file, start);
        out[name] = steady(await call());
      }
      writeFileSync(file, start);
      return out;
    };
    const before = await all();
    await run("color_notes", { said: "blue indoors" });
    const { whole = "", grade = "", ...rest } = await all();
    const lines = whole.split("\n").slice(0, 2);
    expect(lines[1]).toContain('"blue indoors"');
    expect(whole.split("\n").slice(2).join("\n")).toBe(before.whole as string);
    const { colour_notes, ...same } = JSON.parse(grade);
    expect(colour_notes).toEqual(lines);
    expect(JSON.stringify(same, null, 2)).toBe(before.grade as string);
    const { whole: _, grade: __, ...were } = before;
    expect(rest).toEqual(were);
  });

  test("a grade color_grade made is kept without what it was told of the camera and the light", async () => {
    fresh();
    const file = project("liked");
    const told = { cast: { blue: 0.43 }, exposure: 0.37 };
    await run("color_grade", {
      project: file,
      clips: ["c1"],
      film: "warm",
      strength: 0.8,
      ...told,
    });
    const reply = await run("color_notes", { said: "this", project: file, clip: "c1" });
    expect(reply).toEndWith('in "liked": "this", film warm at strength 0.8');
    // With the film off, what's left is the camera's part and the light.
    await run("color_grade", { project: file, clips: ["c2"], film: "off", ...told });
    expect(readFileSync(file, "utf8")).toContain('"fitted": "off 1');
    const off = run("color_notes", { said: "this", project: file, clip: "c2" });
    await expect(off).rejects.toThrow("Clip c2 has no film");
  });

  test("a damaged data.db costs a line, and the grade is saved", async () => {
    fresh();
    writeFileSync(join(home, "data.db"), "not a database ".repeat(500));
    const file = project("damaged");
    const r = JSON.parse(await run("color_grade", { project: file }));
    expect(r.colour_notes).toEqual([expect.stringContaining("couldn't be read")]);
    expect(r.saved).toBe(file);
    expect(readFileSync(file, "utf8")).toContain('"fitted"');
  });
});
