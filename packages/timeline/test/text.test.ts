import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "../src/changes.ts";
import { compile, edit, load } from "../src/index.ts";

/** A text placed anywhere, with its own size and font (#396). */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project folder as the workspace lays it out, with `fonts` in its library, and its video's project file. */
const project = (fonts: string[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), "mb-text-"));
  dirs.push(dir);
  mkdirSync(join(dir, "assets", "fonts"), { recursive: true });
  // What's in the file is never read here: a font is found by its name.
  for (const f of fonts) writeFileSync(join(dir, "assets", "fonts", f), "");
  const file = join(dir, "videos", "talk", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  return file;
};
const title = { op: "add", type: "text", text: "Hello", from: 1, to: 2 };

test("a text keeps where it is across the picture, its size and its font", () => {
  const file = project(["Brand Sans.ttf"]);
  const outline = edit(file, [
    { ...title, x: 0.25, y: 0.1, size: 1.5, font: "Anton" },
    { ...title, text: "Ours", font: "Brand Sans" },
    { ...title, text: "Plain" },
  ]);
  expect(outline).toContain('text "Hello" y 0.1 x 0.25 size 1.5 font "Anton"');
  expect(outline).toContain('text "Ours" font "Brand Sans"');
  expect(outline).toEndWith('text "Plain"');
  const { project: p } = load(file);
  expect(p.texts[0]).toEqual({
    ...{ id: "t1", text: "Hello", from: 1, to: 2 },
    ...{ x: 0.25, y: 0.1, size: 1.5, font: "Anton" },
  });
  // A text that says none of it is as it always was, in the file and for render.
  expect(p.texts[2]).toEqual({ id: "t3", text: "Plain", from: 1, to: 2 });
  const { texts } = compile(p, "/films");
  expect(texts[0]).toEqual({
    ...{ text: "Hello", from: 1, to: 2 },
    ...{ x: 0.25, y: 0.1, size: 1.5, font: "Anton" },
  });
  expect(texts[2]).toEqual({ text: "Plain", from: 1, to: 2 });
  // Null clears a field, as for any other.
  edit(file, [{ op: "set", id: "t1", x: null, size: null, font: null }]);
  expect(load(file).project.texts[0]).toEqual({ id: "t1", text: "Hello", from: 1, to: 2, y: 0.1 });
});

test("a place outside the picture, a size out of range and an empty font are refused", () => {
  const file = project();
  for (const [bad, why] of [
    [{ x: 1.2 }, /x/],
    [{ x: -0.1 }, /x/],
    [{ size: 0.1 }, /size/],
    [{ size: 5 }, /size/],
    [{ size: "big" }, /size/],
    [{ font: "" }, /font must be a font's name: Inter, .*assets\/fonts/],
    [{ font: 3 }, /font must be a font's name/],
  ] as const) {
    expect(() => edit(file, [{ ...title, ...bad }])).toThrow(why);
  }
  // All or none: nothing of a refused edit is saved.
  expect(load(file).project.texts).toEqual([]);
});

test("a font has to be pinned or in the project's library, and the refusal says which there are", () => {
  const file = project(["Brand Sans.ttf", "Poster.woff2", "notes.txt"]);
  expect(() => edit(file, [{ ...title, font: "Helvetica" }])).toThrow(
    `There's no font "Helvetica". A text or the captions can be set in Inter, Montserrat, Anton, Archivo Black, Bebas Neue, Oswald, Bangers, Space Grotesk, Playfair Display, Charis SIL, and from the project's assets/fonts Brand Sans, Poster.`,
  );
  expect(() => edit(file, [{ op: "set", captions: { style: { font: "Helvetica" } } }])).toThrow(
    `There's no font "Helvetica".`,
  );
  // By name in any case, or by its file's name.
  edit(file, [
    { ...title, font: "brand sans" },
    { ...title, font: "Poster.woff2" },
    { ...title, font: "bangers" },
    { op: "set", captions: { style: { font: "Poster" } } },
  ]);
  expect(load(file).project.texts.map((t) => t.font)).toEqual([
    "brand sans",
    "Poster.woff2",
    "bangers",
  ]);
  // With no library the refusal says where a font file goes.
  expect(() => edit(project(), [{ ...title, font: "Poster" }])).toThrow(
    /Charis SIL, or a font file put in the project's assets\/fonts\.$/,
  );
});

test("a font that has gone missing since doesn't stop another edit", () => {
  const file = project(["Brand Sans.ttf"]);
  edit(file, [
    { ...title, font: "Brand Sans" },
    { op: "set", captions: { style: { font: "Brand Sans" } } },
  ]);
  rmSync(join(file, "..", "..", "..", "assets", "fonts", "Brand Sans.ttf"));
  // Neither the text nor the captions is given a font by this edit, so none is asked for.
  edit(file, [
    { op: "set", id: "t1", text: "Hello again", x: 0.2 },
    { op: "set", captions: { y: 0.4, style: { font: "Brand Sans" } } },
  ]);
  expect(load(file).project.texts[0]?.font).toBe("Brand Sans");
  // Asking for it again is refused: it isn't there to be drawn in.
  expect(() => edit(file, [{ ...title, font: "Brand Sans" }])).toThrow(
    `There's no font "Brand Sans".`,
  );
});

test("what changed about a text's place, size and font is said in words", () => {
  const file = project(["Brand Sans.ttf"]);
  edit(file, [title, { ...title, text: "Low", y: 0.9, x: 0.8, size: 2, font: "Anton" }]);
  const said = (ops: object[]) => {
    const a = load(file).project;
    edit(file, ops);
    return describe(a, load(file).project).map((c) => c.text);
  };
  const all = said([
    { op: "set", id: "t1", x: 0.2, size: 1.5, font: "Brand Sans" },
    { op: "set", id: "t2", y: 0.5, x: 0.9, size: 1, font: null },
  ]);
  expect(all).toEqual([
    'Text "Hello" at 0:01.0 moved left 30% of the picture',
    'Text "Hello" at 0:01.0 made bigger',
    'Text "Hello" at 0:01.0 set in Brand Sans',
    'Text "Low" at 0:01.0 moved up 40% and right 10% of the picture',
    'Text "Low" at 0:01.0 made smaller',
    'Text "Low" at 0:01.0 set in the captions\' font',
  ]);
  expect(all.join()).not.toMatch(/\b[xy]\b|size|0\.\d/);
  // The middle and the size it already had, written out, are no change to say.
  expect(said([{ op: "set", id: "t2", size: null }])).toEqual([]);
  expect(said([{ op: "set", id: "t1", x: 0.5 }])).toEqual([
    'Text "Hello" at 0:01.0 moved right 30% of the picture',
  ]);
  expect(said([{ op: "set", id: "t1", x: null }])).toEqual([]);
  // A font is found whatever its case, so another case of its name is the same font.
  expect(said([{ op: "set", id: "t1", font: "brand sans" }])).toEqual([]);
});
