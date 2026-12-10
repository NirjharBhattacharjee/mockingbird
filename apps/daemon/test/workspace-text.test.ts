import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPTION_FONTS } from "@mockingbird/captions";
import type { State } from "@mockingbird/wire";
import { cleanup, NOT_PLAIN, setup } from "./workspace-setup.ts";

/** A text's place across, its size and its font, changed by hand (#461). */

afterEach(cleanup);

/** Imports font files of these names into the project's library. */
async function bring({ r, base, call }: Awaited<ReturnType<typeof setup>>, names: string[]) {
  const headers = { authorization: `Bearer ${r.token}` };
  const state = (await (await fetch(`${base}/api/state`, { headers })).json()) as State;
  const project = state.projects[0]?.id ?? "";
  const from = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-font-")));
  try {
    const files = names.map((n) => join(from, n));
    for (const f of files) writeFileSync(f, "not really a font");
    const imported = await call(`/api/projects/${project}/library`, { files });
    expect(imported.status).toBe(200);
  } finally {
    rmSync(from, { recursive: true, force: true });
  }
}

test("a text's x, size and font are set by hand as one version and listed with the video", async () => {
  const { hand, file, video } = await setup();
  const before = await video();
  expect(before.fonts).toEqual([...CAPTION_FONTS]);
  expect(before.timelines[0]?.texts[0]).not.toHaveProperty("x");

  const res = await hand([{ op: "set", id: "t1", x: 0.3, size: 1.5, font: "Anton" }]);
  expect([res.status, res.json]).toEqual([200, {}]);
  expect(JSON.parse(readFileSync(file, "utf8")).texts[0]).toMatchObject({
    x: 0.3,
    size: 1.5,
    font: "Anton",
  });
  const after = await video();
  expect(after.versions.length).toBe(before.versions.length + 1);
  expect(after.timelines[0]?.texts[0]).toMatchObject({ x: 0.3, size: 1.5, font: "Anton" });
});

test("an x outside the picture, a size past four and a missing font are each refused in a sentence", async () => {
  const { hand, file, video } = await setup();
  const was = readFileSync(file, "utf8");
  const versions = (await video()).versions.length;
  const cases: [op: object, error: string][] = [
    [{ x: 1.2 }, "That would put it outside the picture, so nothing was changed."],
    [
      { size: 5 },
      "A text can be from a quarter to four times the size of the captions, so nothing was changed.",
    ],
    [
      { font: "No Such Font" },
      "That font isn't one the video can use, so nothing was changed. Pick one from the list, or bring it into the library.",
    ],
  ];
  for (const [op, error] of cases) {
    const res = await hand([{ op: "set", id: "t1", ...op }]);
    expect([op, res.status, res.json]).toEqual([op, 400, { error }]);
    expect(error).not.toMatch(NOT_PLAIN);
  }
  expect(readFileSync(file, "utf8")).toBe(was);
  expect((await video()).versions.length).toBe(versions);
});

test("a font imported into the library is offered, and a text can be set in it", async () => {
  const w = await setup();
  const { hand, file, video } = w;
  // Named like a pinned family, it's listed once.
  await bring(w, ["Brand Sans.ttf", "anton.otf"]);
  expect((await video()).fonts).toEqual([...CAPTION_FONTS, "Brand Sans"]);
  const res = await hand([{ op: "set", id: "t1", font: "Brand Sans" }]);
  expect([res.status, res.json]).toEqual([200, {}]);
  expect(JSON.parse(readFileSync(file, "utf8")).texts[0].font).toBe("Brand Sans");
});

test("a font with a name over a hundred characters can be set", async () => {
  const w = await setup();
  const name = "Long ".repeat(24).trim();
  await bring(w, [`${name}.ttf`]);
  const res = await w.hand([{ op: "set", id: "t1", font: name }]);
  expect([res.status, res.json]).toEqual([200, {}]);
  expect(JSON.parse(readFileSync(w.file, "utf8")).texts[0].font).toBe(name);
});

test("library fonts that differ only in case are listed once, as the one the name finds", async () => {
  const w = await setup();
  await bring(w, ["brand.ttf", "Brand.otf"]);
  expect((await w.video()).fonts).toEqual([...CAPTION_FONTS, "Brand"]);
});

test("a font is saved by the name it's listed by, however it was typed", async () => {
  const w = await setup();
  await bring(w, ["Brand Sans.ttf"]);
  const cases = [
    [" anton ", "Anton"],
    ["brand sans.TTF", "Brand Sans"],
  ];
  for (const [typed, listed] of cases) {
    const res = await w.hand([{ op: "set", id: "t1", font: typed }]);
    expect([res.status, res.json]).toEqual([200, {}]);
    expect(JSON.parse(readFileSync(w.file, "utf8")).texts[0].font).toBe(listed);
  }
});
